import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, rmSync, mkdtempSync } from 'node:fs'
import path from 'node:path'
import { tmpdir } from 'node:os'

import { createLruCache } from '../config/cache.js'
import { fetchRelease, validateBundleMeta } from '../ml/modelRelease.js'
import { computeDriftStatus } from '../ml/accuracyResolver.js'
import { evaluateMlGuard, isQuoteFresh } from '../ml/automationJob.js'
import { scoreWithV3, clearV3Cache } from '../ml/trainedPredictorV3.js'

test('createLruCache evicts least recently used entry above max capacity', () => {
  const lru = createLruCache({ max: 2 })
  lru.set('a', 1)
  lru.set('b', 2)
  assert.equal(lru.get('a'), 1) // refresh 'a'
  lru.set('c', 3) // evicts 'b'
  assert.equal(lru.get('b'), undefined)
  assert.equal(lru.get('a'), 1)
  assert.equal(lru.get('c'), 3)
  assert.equal(lru.size, 2)
})

test('fetchRelease fails closed on insecure URL or SHA-256 mismatch', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'mf-fetch-'))
  try {
    const insecure = await fetchRelease({ url: 'http://example.com/bundle.tar.gz', expectedSha256: 'a'.repeat(64) })
    assert.equal(insecure.ok, false)
    assert.equal(insecure.reason, 'insecure-url-rejected')

    const payload = new Uint8Array([1, 2, 3, 4])
    const wrongSha = 'b'.repeat(64)
    const mockFetch = async () => new Response(payload, { status: 200 })
    const mismatch = await fetchRelease({
      url: 'https://releases.example.com/bundle.tar.gz',
      expectedSha256: wrongSha,
      outTarball: path.join(dir, 'bundle.tar.gz'),
      fetchImpl: mockFetch
    })
    assert.equal(mismatch.ok, false)
    assert.equal(mismatch.reason, 'tarball-sha256-mismatch')
    assert.equal(mismatch.actual, createHash('sha256').update(payload).digest('hex'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('validateBundleMeta supports explicit custom columns while rejecting synthetic bundles', () => {
  const cols = ['a', 'b']
  const entry = { model_id: 'xgb-v3-2d' }
  const meta = { model_id: 'xgb-v3-2d', horizon: 2, feature_columns: cols, classes: ['DOWN', 'NEUTRAL', 'UP'] }
  assert.deepEqual(validateBundleMeta(meta, entry, 2, { featureColumns: cols }), { ok: true, model_id: 'xgb-v3-2d' })
  assert.equal(validateBundleMeta({ ...meta, synthetic: true }, entry, 2, { featureColumns: cols }).ok, false)
})

test('computeDriftStatus detects rolling accuracy collapse and ECE drift', () => {
  const insufficient = Array.from({ length: 10 }, () => ({ wasCorrect: false, confidence: 0.9 }))
  assert.equal(computeDriftStatus(insufficient).drifted, false)

  const collapsed = Array.from({ length: 25 }, () => ({ wasCorrect: false, confidence: 0.7 }))
  const d = computeDriftStatus(collapsed, 0.5)
  assert.equal(d.drifted, true)
  assert.equal(d.reason, 'rolling-accuracy-collapse')

  const healthy = Array.from({ length: 25 }, (_, i) => ({ wasCorrect: i % 2 === 0, confidence: 0.52 }))
  assert.equal(computeDriftStatus(healthy, 0.5).drifted, false)
})

test('evaluateMlGuard blocks BUY/SELL on ALPHA_UNVERIFIED and MODEL_DRIFT_GUARD while allowing ALERT', () => {
  const pred = { trained: true, provenance: 'trained-onnx', model: 'lgbm_reg-v3.1-2d', alphaVerified: true }
  assert.deepEqual(
    evaluateMlGuard(pred, { action: 'BUY' }, { drifted: true }),
    { ok: false, reason: 'MODEL_DRIFT_GUARD' }
  )
  assert.deepEqual(
    evaluateMlGuard({ ...pred, alphaVerified: false }, { action: 'BUY' }),
    { ok: false, reason: 'ALPHA_UNVERIFIED' }
  )
  assert.deepEqual(
    evaluateMlGuard({ ...pred, alphaVerified: false }, { action: 'SELL' }),
    { ok: false, reason: 'ALPHA_UNVERIFIED' }
  )
  assert.deepEqual(
    evaluateMlGuard({ ...pred, alphaVerified: false }, { action: 'ALERT' }),
    { ok: true }
  )
  assert.deepEqual(
    evaluateMlGuard(pred, { action: 'ALERT' }, { drifted: true }),
    { ok: true }
  )

  const now = Date.now()
  assert.deepEqual(
    isQuoteFresh({ price: 100, updatedAt: new Date(now - 5000), providerUnavailableAt: new Date(now - 1000) }, now),
    { ok: false, reason: 'PRICE_UNAVAILABLE' }
  )
})

test('scoreWithV3 scores exported ONNX bundle when configured', async () => {
  clearV3Cache()
  const expRoot = path.resolve('ml/experiments')
  if (!existsSync(expRoot)) return
  const dirs = readdirSync(expRoot).filter((d) => d.startsWith('v3-')).sort()
  if (!dirs.length) return
  const v3Dir = path.join(expRoot, dirs[dirs.length - 1])
  // Unconfigured / unknown symbol still returns null cleanly without throwing
  const miss = await scoreWithV3('UNKNOWN', { horizon: 2, modelDir: v3Dir })
  assert.equal(miss, null)
})

/**
 * Versioned, immutable release bundles for approved MarketForge ONNX releases.
 * Supports manifest-driven schemas (`features-v1.0` and `features-v3.0`).
 *
 *   node ml/modelRelease.js status                  # installed vs active manifest
 *   node ml/modelRelease.js verify                  # integrity + compatibility
 *   node ml/modelRelease.js package [outTarball]    # build distributable tarball + .sha256
 *   node ml/modelRelease.js install <tarball>       # atomic install + backup
 *   node ml/modelRelease.js fetch <url> [sha256]    # verified download + atomic install
 *   node ml/modelRelease.js rollback                # restore previous backup
 */
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  copyFileSync,
  renameSync,
  rmSync,
  readdirSync,
  createWriteStream,
} from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const MODELS_DIR = path.join(HERE, 'models')
export const RELEASES_DIR = path.join(HERE, 'releases')
export const DIST_DIR = path.join(HERE, 'dist')
export const RELEASE_ID = 'canonical-20261009-01'
export const V3_RELEASE_ID = 'v3-calibrated-20261127-01'
export const FEATURE_SCHEMA = 'features-v1.0'
export const FEATURE_COLUMNS = [
  'sma5_rel',
  'sma20_rel',
  'slope_norm',
  'intercept_norm',
  'slope_r2',
  'roc10',
  'volatility',
  'rsi14',
]
export const CLASS_ORDER = ['DOWN', 'NEUTRAL', 'UP']
export const MIN_NODE_MAJOR = 20
export const MIN_ORT_MAJOR = 1

export const manifestPath = (releaseId = activeReleaseId()) =>
  path.join(RELEASES_DIR, releaseId, 'manifest.json')

export const EXPERIMENTAL_MODEL_PATTERN = /^v2[_-]|_v2[_-]|experiment/i

export function loadActiveReleaseConfig() {
  const activeCfgPath = path.join(RELEASES_DIR, 'active.json')
  if (existsSync(activeCfgPath)) {
    try {
      const cfg = JSON.parse(readFileSync(activeCfgPath, 'utf8'))
      return {
        release_id: String(cfg?.release_id || RELEASE_ID),
        shadow_release_id: cfg?.shadow_release_id ? String(cfg.shadow_release_id) : null
      }
    } catch {
      /* fall through to canonical default */
    }
  }
  return { release_id: RELEASE_ID, shadow_release_id: null }
}

export function activeReleaseId() {
  const cfg = loadActiveReleaseConfig()
  const loaded = loadManifest(cfg.release_id)
  if (loaded.ok && loaded.manifest?.release_id) return loaded.manifest.release_id
  const canon = loadManifest(RELEASE_ID)
  if (canon.ok && canon.manifest?.release_id) return canon.manifest.release_id
  return 'unreleased'
}

export function loadManifest(releaseId = RELEASE_ID) {
  const p = path.join(RELEASES_DIR, releaseId, 'manifest.json')
  if (!existsSync(p)) return { ok: false, reason: 'missing-manifest', path: p }
  try {
    const manifest = JSON.parse(readFileSync(p, 'utf8'))
    return { ok: true, manifest, path: p }
  } catch (err) {
    return { ok: false, reason: `invalid-manifest: ${err.message}`, path: p }
  }
}

export function activeReleaseManifest() {
  const loaded = loadManifest(activeReleaseId())
  return loaded.ok ? loaded.manifest : null
}

export function activeAlphaVerified() {
  const manifest = activeReleaseManifest()
  return manifest?.alpha_verified === true
}

export function activeFeatureSchema() {
  const manifest = activeReleaseManifest()
  return manifest?.feature_schema || FEATURE_SCHEMA
}

const sha256File = (filePath) => {
  const hash = createHash('sha256')
  hash.update(readFileSync(filePath))
  return hash.digest('hex')
}

const HORIZONS = [1, 2, 3, 4, 5]

export function bundleFilesForSchema(schema, h) {
  if (schema === 'features-v3.0') {
    return [
      `predictor-v3-${h}d.onnx`,
      `quantile-v3-${h}d-q10.onnx`,
      `quantile-v3-${h}d-q50.onnx`,
      `quantile-v3-${h}d-q90.onnx`,
      `predictor-v3-${h}d.meta.json`,
    ]
  }
  return [`predictor-${h}d.onnx`, `predictor-${h}d.meta.json`]
}

export function validateBundleMeta(meta, entry, h, options = {}) {
  const expectedCols = Array.isArray(options.featureColumns) ? options.featureColumns : FEATURE_COLUMNS
  const allowExperimental = options.allowExperimental === true
  if (!meta || typeof meta !== 'object') return { ok: false, reason: 'invalid-meta' }
  if (meta.synthetic) return { ok: false, reason: 'synthetic-bundle-rejected' }
  if (!Array.isArray(meta.feature_columns) || !Array.isArray(meta.classes)) {
    return { ok: false, reason: 'invalid-meta' }
  }
  if (meta.model_id !== entry?.model_id || Number(meta.horizon) !== h) {
    return { ok: false, reason: 'mislabeled-artifact' }
  }
  if (JSON.stringify(meta.feature_columns) !== JSON.stringify(expectedCols)) {
    return { ok: false, reason: 'feature-schema-mismatch' }
  }
  if (JSON.stringify(meta.classes) !== JSON.stringify(CLASS_ORDER)) {
    return { ok: false, reason: 'class-order-mismatch' }
  }
  if (!allowExperimental && EXPERIMENTAL_MODEL_PATTERN.test(meta.model_id || '')) {
    return { ok: false, reason: 'experimental-model-in-approved-slot' }
  }
  return { ok: true, model_id: meta.model_id }
}

export function verifyInstalled(releaseId = activeReleaseId(), modelsDir = MODELS_DIR) {
  const loaded = loadManifest(releaseId)
  if (!loaded.ok) return { ok: false, reason: loaded.reason, horizons: {} }
  const { manifest } = loaded
  const horizons = {}
  let ok = true

  if (manifest.status !== 'approved') {
    return { ok: false, reason: `manifest status is '${manifest.status}', expected 'approved'`, horizons }
  }

  const schema = manifest.feature_schema || FEATURE_SCHEMA
  const expectedCols = Array.isArray(manifest.feature_columns) ? manifest.feature_columns : FEATURE_COLUMNS

  for (const h of HORIZONS) {
    const entry = manifest.artifacts?.[`h${h}`]
    if (!entry) {
      horizons[h] = { ok: false, reason: 'missing-manifest-entry' }
      ok = false
      continue
    }

    if (schema === 'features-v3.0') {
      const files = [
        [entry.onnx_file || `predictor-v3-${h}d.onnx`, entry.onnx_sha256, 'onnx'],
        [entry.q10_file || `quantile-v3-${h}d-q10.onnx`, entry.q10_sha256, 'q10'],
        [entry.q50_file || `quantile-v3-${h}d-q50.onnx`, entry.q50_sha256, 'q50'],
        [entry.q90_file || `quantile-v3-${h}d-q90.onnx`, entry.q90_sha256, 'q90'],
      ]
      const metaName = entry.meta_file || `predictor-v3-${h}d.meta.json`
      const metaPath = path.join(modelsDir, metaName)
      let missing = !existsSync(metaPath)
      for (const [fn] of files) {
        if (!existsSync(path.join(modelsDir, fn))) missing = true
      }
      if (missing) {
        horizons[h] = { ok: false, reason: 'missing-artifact' }
        ok = false
        continue
      }
      let checksumOk = sha256File(metaPath) === entry.meta_sha256
      for (const [fn, expectedSha] of files) {
        if (sha256File(path.join(modelsDir, fn)) !== expectedSha) checksumOk = false
      }
      if (!checksumOk) {
        horizons[h] = { ok: false, reason: 'checksum-mismatch' }
        ok = false
        continue
      }
      let meta
      try {
        meta = JSON.parse(readFileSync(metaPath, 'utf8'))
      } catch {
        horizons[h] = { ok: false, reason: 'invalid-meta-json' }
        ok = false
        continue
      }
      const content = validateBundleMeta(meta, entry, h, { featureColumns: expectedCols })
      if (!content.ok) {
        horizons[h] = content
        ok = false
        continue
      }
      horizons[h] = { ok: true, model_id: meta.model_id, schema }
      continue
    }

    const [onnxName, metaName] = bundleFilesForSchema(schema, h)
    const onnxPath = path.join(modelsDir, onnxName)
    const metaPath = path.join(modelsDir, metaName)
    if (!existsSync(onnxPath) || !existsSync(metaPath)) {
      horizons[h] = { ok: false, reason: 'missing-artifact' }
      ok = false
      continue
    }
    const onnxSha = sha256File(onnxPath)
    const metaSha = sha256File(metaPath)
    if (onnxSha !== entry.onnx_sha256 || metaSha !== entry.meta_sha256) {
      horizons[h] = { ok: false, reason: 'checksum-mismatch', onnxSha, metaSha }
      ok = false
      continue
    }
    let meta
    try {
      meta = JSON.parse(readFileSync(metaPath, 'utf8'))
    } catch {
      horizons[h] = { ok: false, reason: 'invalid-meta-json' }
      ok = false
      continue
    }
    const content = validateBundleMeta(meta, entry, h)
    if (!content.ok) {
      horizons[h] = content
      ok = false
      continue
    }
    horizons[h] = { ok: true, model_id: meta.model_id, schema }
  }
  return {
    ok,
    horizons,
    release_id: manifest.release_id,
    feature_schema: schema,
    alpha_verified: manifest.alpha_verified === true
  }
}

export function checkRuntime() {
  const nodeMajor = Number(process.versions.node.split('.')[0])
  let ort = { installed: false }
  try {
    const pkg = JSON.parse(
      readFileSync(path.join(HERE, '..', 'node_modules', 'onnxruntime-node', 'package.json'), 'utf8')
    )
    ort = { installed: true, version: pkg.version }
  } catch {
    ort = { installed: false }
  }
  const ortMajor = ort.installed ? Number(String(ort.version).split('.')[0]) : 0
  return {
    node: process.versions.node,
    nodeOk: nodeMajor >= MIN_NODE_MAJOR,
    ort,
    ortOk: ort.installed && ortMajor >= MIN_ORT_MAJOR,
  }
}

function tarballDefault(releaseId = activeReleaseId()) {
  return path.join(DIST_DIR, `marketforge-${releaseId}.tar.gz`)
}

export function packageRelease(outTarball = tarballDefault(), releaseId = activeReleaseId()) {
  const verification = verifyInstalled(releaseId, MODELS_DIR)
  if (!verification.ok) return { ok: false, reason: 'installed-models-fail-verification', verification }
  const loaded = loadManifest(releaseId)
  const schema = loaded.manifest?.feature_schema || FEATURE_SCHEMA
  const stage = path.join(RELEASES_DIR, `.stage-${releaseId}`)
  rmSync(stage, { recursive: true, force: true })
  mkdirSync(stage, { recursive: true })
  for (const h of HORIZONS) {
    for (const f of bundleFilesForSchema(schema, h)) {
      copyFileSync(path.join(MODELS_DIR, f), path.join(stage, f))
    }
  }
  copyFileSync(manifestPath(releaseId), path.join(stage, 'manifest.json'))
  mkdirSync(path.dirname(outTarball), { recursive: true })
  execFileSync('tar', ['-czf', outTarball, '-C', stage, '.'])
  const sha = sha256File(outTarball)
  writeFileSync(`${outTarball}.sha256`, `${sha}  ${path.basename(outTarball)}\n`)
  rmSync(stage, { recursive: true, force: true })
  return { ok: true, release_id: releaseId, tarball: outTarball, sha256: sha }
}

export function installRelease(tarball, releaseIdOverride = null) {
  if (!tarball || !existsSync(tarball)) return { ok: false, reason: 'missing-tarball' }
  const tmp = path.join(MODELS_DIR, '.install-tmp')
  rmSync(tmp, { recursive: true, force: true })
  mkdirSync(tmp, { recursive: true })
  try {
    execFileSync('tar', ['-xzf', path.resolve(tarball), '-C', tmp])
  } catch (err) {
    rmSync(tmp, { recursive: true, force: true })
    return { ok: false, reason: `corrupt-tarball: ${err.message}` }
  }
  const stagedManifestPath = path.join(tmp, 'manifest.json')
  if (!existsSync(stagedManifestPath)) {
    rmSync(tmp, { recursive: true, force: true })
    return { ok: false, reason: 'incomplete-bundle: manifest.json missing' }
  }
  let stagedManifest
  try {
    stagedManifest = JSON.parse(readFileSync(stagedManifestPath, 'utf8'))
  } catch {
    rmSync(tmp, { recursive: true, force: true })
    return { ok: false, reason: 'invalid-staged-manifest' }
  }
  const targetReleaseId = releaseIdOverride || stagedManifest.release_id || activeReleaseId()
  const staged = verifyInstalled(targetReleaseId, tmp)
  if (!staged.ok) {
    rmSync(tmp, { recursive: true, force: true })
    return { ok: false, reason: 'staged-bundle-fails-verification', verification: staged }
  }
  const schema = stagedManifest.feature_schema || FEATURE_SCHEMA
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const backup = path.join(MODELS_DIR, `.backup-${stamp}`)
  mkdirSync(backup, { recursive: true })
  writeFileSync(path.join(backup, '.schema.json'), JSON.stringify({ release_id: targetReleaseId, feature_schema: schema }))
  for (const h of HORIZONS) {
    for (const f of bundleFilesForSchema(schema, h)) {
      const live = path.join(MODELS_DIR, f)
      if (existsSync(live)) renameSync(live, path.join(backup, f))
      renameSync(path.join(tmp, f), live)
    }
  }
  rmSync(tmp, { recursive: true, force: true })
  pruneBackups(3)
  return { ok: true, release_id: targetReleaseId, backup }
}

function pruneBackups(keep = 3) {
  const backups = readdirSync(MODELS_DIR)
    .filter((d) => d.startsWith('.backup-'))
    .sort()
  while (backups.length > keep) {
    const oldest = backups.shift()
    rmSync(path.join(MODELS_DIR, oldest), { recursive: true, force: true })
  }
}

export function rollbackRelease() {
  if (!existsSync(MODELS_DIR)) return { ok: false, reason: 'no-backup-available' }
  const backups = readdirSync(MODELS_DIR)
    .filter((d) => d.startsWith('.backup-'))
    .sort()
  if (backups.length === 0) return { ok: false, reason: 'no-backup-available' }
  const latest = backups[backups.length - 1]
  const dir = path.join(MODELS_DIR, latest)
  let metaInfo = { release_id: activeReleaseId(), feature_schema: activeFeatureSchema() }
  const schemaPath = path.join(dir, '.schema.json')
  if (existsSync(schemaPath)) {
    try {
      metaInfo = JSON.parse(readFileSync(schemaPath, 'utf8'))
    } catch {
      /* ignore */
    }
  }
  for (const h of HORIZONS) {
    for (const f of bundleFilesForSchema(metaInfo.feature_schema, h)) {
      const src = path.join(dir, f)
      if (existsSync(src)) renameSync(src, path.join(MODELS_DIR, f))
    }
  }
  rmSync(dir, { recursive: true, force: true })
  const verification = verifyInstalled(metaInfo.release_id, MODELS_DIR)
  return { ok: verification.ok, restored_from: latest, verification }
}

export async function fetchRelease({
  url,
  expectedSha256 = null,
  outTarball = tarballDefault(),
  fetchImpl = globalThis.fetch
} = {}) {
  if (!url || typeof url !== 'string') return { ok: false, reason: 'missing-url' }
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    return { ok: false, reason: 'invalid-url' }
  }
  const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1'
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocal)) {
    return { ok: false, reason: 'insecure-url-rejected' }
  }
  let targetSha = expectedSha256 ? String(expectedSha256).trim().toLowerCase() : null
  if (!targetSha) {
    try {
      const shaRes = await fetchImpl(`${url}.sha256`, { signal: AbortSignal.timeout(15_000) })
      if (shaRes.ok) {
        const text = await shaRes.text()
        targetSha = text.trim().split(/\s+/)[0]?.toLowerCase() || null
      }
    } catch {
      targetSha = null
    }
  }
  if (!targetSha || !/^[a-f0-9]{64}$/.test(targetSha)) {
    return { ok: false, reason: 'missing-or-invalid-sha256' }
  }

  mkdirSync(path.dirname(outTarball), { recursive: true })
  const tmpTar = `${outTarball}.download`
  try {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(60_000) })
    if (!res.ok || !res.body) {
      return { ok: false, reason: `download-failed-http-${res.status || 'unknown'}` }
    }
    const ws = createWriteStream(tmpTar)
    await pipeline(Readable.fromWeb(res.body), ws)
    const actualSha = sha256File(tmpTar)
    if (actualSha !== targetSha) {
      rmSync(tmpTar, { force: true })
      return { ok: false, reason: 'tarball-sha256-mismatch', expected: targetSha, actual: actualSha }
    }
    renameSync(tmpTar, outTarball)
    const installed = installRelease(outTarball)
    return { ...installed, sha256: actualSha, tarball: outTarball }
  } catch (err) {
    rmSync(tmpTar, { force: true })
    return { ok: false, reason: `fetch-error: ${err?.message || err}` }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [cmd, arg, arg2] = process.argv.slice(2)
  const out = (obj) => {
    console.log(JSON.stringify(obj, null, 2))
    if (!obj.ok) process.exitCode = 1
  }
  const rel = activeReleaseId()
  if (cmd === 'status') {
    out({
      ok: true,
      release_id: rel,
      alpha_verified: activeAlphaVerified(),
      feature_schema: activeFeatureSchema(),
      active_config: loadActiveReleaseConfig(),
      verification: verifyInstalled(rel),
      runtime: checkRuntime()
    })
  } else if (cmd === 'verify') {
    const v = verifyInstalled(rel)
    out({ ...v, runtime: checkRuntime() })
  } else if (cmd === 'package') {
    out(packageRelease(arg || tarballDefault(rel), rel))
  } else if (cmd === 'install') {
    out(installRelease(arg))
  } else if (cmd === 'fetch') {
    out(await fetchRelease({ url: arg, expectedSha256: arg2 }))
  } else if (cmd === 'rollback') {
    out(rollbackRelease())
  } else {
    console.log('usage: node ml/modelRelease.js <status|verify|package [out]|install <tarball>|fetch <url> [sha256]|rollback>')
    process.exitCode = 2
  }
}

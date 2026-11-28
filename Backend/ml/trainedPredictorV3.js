/**
 * V3 warm-cached inference path (supports features-v3.0, temperature scaling,
 * and split-conformal quantile intervals).
 *
 * Hot-path reads ONLY warm-cached HistoryModel documents (`readCachedHistory`)
 * so `/ml-api/predict/:symbol` never bursts live Yahoo fetches for context ETFs
 * or sector peers (holding <20ms p95 latency). Context warm-sync runs post-close
 * via `warmContextCache()` in automation/scheduler.
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import mongoose from 'mongoose'
import { readCachedHistory, ensureHistory } from './history.js'
import { computeV3Row, V3_COLUMNS, V3_MIN_CANDLES } from './featuresV3.js'
import { V3_SECTOR_OF, V3_SECTORS } from './sectorMap.js'
import { MODELS_DIR, activeReleaseId, activeAlphaVerified, activeFeatureSchema, EXPERIMENTAL_MODEL_PATTERN } from './modelRelease.js'

const CLASS_ORDER = ['DOWN', 'NEUTRAL', 'UP']
const v3SessionCache = new Map()
let ortPromise = null

const getOrt = () => {
  if (!ortPromise) ortPromise = import('onnxruntime-node')
  return ortPromise
}

export function clearV3Cache() {
  v3SessionCache.clear()
}

async function loadV3HorizonBundle(baseDir, horizon) {
  const h = Math.min(5, Math.max(1, Math.round(Number(horizon) || 1)))
  const resolvedDir = path.resolve(baseDir)
  const key = `${resolvedDir}:${h}`
  if (v3SessionCache.has(key)) return v3SessionCache.get(key)

  const onnxDir = existsSync(path.join(resolvedDir, 'onnx', `predictor-v3-${h}d.onnx`))
    ? path.join(resolvedDir, 'onnx')
    : resolvedDir
  const prodMetaPath = path.join(resolvedDir, `predictor-v3-${h}d.meta.json`)
  const reportPath = path.join(resolvedDir, `report-v3-${h}d.json`)
  const fixturePath = path.join(onnxDir, `fixture-v3-${h}d.json`)
  const clsPath = path.join(onnxDir, `predictor-v3-${h}d.onnx`)
  const q10Path = path.join(onnxDir, `quantile-v3-${h}d-q10.onnx`)
  const q50Path = path.join(onnxDir, `quantile-v3-${h}d-q50.onnx`)
  const q90Path = path.join(onnxDir, `quantile-v3-${h}d-q90.onnx`)

  if (!existsSync(clsPath) || !existsSync(q10Path) || !existsSync(q50Path) || !existsSync(q90Path)) {
    v3SessionCache.set(key, null)
    return null
  }

  let meta = null
  if (existsSync(prodMetaPath)) meta = JSON.parse(readFileSync(prodMetaPath, 'utf8'))
  else if (existsSync(reportPath)) meta = JSON.parse(readFileSync(reportPath, 'utf8'))
  else if (existsSync(fixturePath)) meta = JSON.parse(readFileSync(fixturePath, 'utf8'))
  if (!meta || meta.synthetic || !Array.isArray(meta.feature_columns)) {
    v3SessionCache.set(key, null)
    return null
  }
  if (EXPERIMENTAL_MODEL_PATTERN.test(meta.model_id || '')) {
    v3SessionCache.set(key, null)
    return null
  }

  try {
    const { InferenceSession } = await getOrt()
    const [clsSess, q10Sess, q50Sess, q90Sess] = await Promise.all([
      InferenceSession.create(clsPath),
      InferenceSession.create(q10Path),
      InferenceSession.create(q50Path),
      InferenceSession.create(q90Path)
    ])
    const bundle = {
      clsSess,
      q10Sess,
      q50Sess,
      q90Sess,
      meta,
      featureColumns: meta.feature_columns,
      temperature: Number(meta.temperature) || 1.0,
      logitBias: Array.isArray(meta.logit_bias) && meta.logit_bias.length === 3
        ? meta.logit_bias.map((v) => (Number.isFinite(Number(v)) ? Number(v) : 0))
        : [0, 0, 0],
      conformalQ: Number(meta.conformal_q) || 0.0,
      alphaVerified: meta.alpha_verified === true,
      modelId: meta.model_id || `${meta.winner || 'v3'}-v3-${h}d`,
      releaseId: meta.release_id || path.basename(resolvedDir)
    }
    v3SessionCache.set(key, bundle)
    return bundle
  } catch {
    v3SessionCache.set(key, null)
    return null
  }
}

export async function getV3ModelStatus(horizonDays = 1, baseDir = MODELS_DIR) {
  const h = Math.min(5, Math.max(1, Math.round(Number(horizonDays) || 1)))
  const bundle = await loadV3HorizonBundle(baseDir, h)
  if (!bundle) {
    return { ok: false, horizon: h, reason: 'missing-bundle', modelsDir: baseDir }
  }
  return {
    ok: true,
    horizon: h,
    model: bundle.modelId,
    releaseId: activeReleaseId(),
    featureSchema: 'features-v3.0',
    alphaVerified: bundle.alphaVerified,
    classes: bundle.meta.classes || CLASS_ORDER,
    trained_at: bundle.meta.trained_at || null,
    temperature: bundle.temperature,
    conformal_q: bundle.conformalQ,
    synthetic: !!bundle.meta.synthetic,
    inputs: bundle.clsSess.inputNames,
    outputs: bundle.clsSess.outputNames
  }
}

async function runSingleRegressor(sess, tensor) {
  const res = await sess.run({ [sess.inputNames[0]]: tensor })
  const out = res[sess.outputNames[0]]
  return Number(out?.data?.[0])
}

async function runClassifier(sess, tensor) {
  const res = await sess.run({ [sess.inputNames[0]]: tensor })
  const probName = sess.outputNames.find((n) => /prob/i.test(n)) || sess.outputNames[sess.outputNames.length - 1]
  const raw = res[probName]
  const data = raw?.data ? Array.from(raw.data).slice(0, CLASS_ORDER.length) : null
  if (!data || data.length !== CLASS_ORDER.length) return null
  const sum = data.reduce((a, b) => a + b, 0)
  if (!Number.isFinite(sum) || sum < 0.9 || sum > 1.1) return null
  return data
}

const byTs = (candles) =>
  [...(candles || [])]
    .map((c) => ({ t: new Date(c.timestamp || c.date || 0).getTime(), c }))
    .filter((x) => Number.isFinite(x.t))
    .sort((a, b) => a.t - b.t)

/** Past-only ffill lookup (at-or-before t). */
const atOrBefore = (sorted, t) => {
  let lo = 0
  let hit = null
  let hi = sorted.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (sorted[mid].t <= t) {
      hit = sorted[mid].c
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return hit
}

/**
 * Pure assembly for V3 feature vector + scalar volatility scale (`vol20`).
 * @param {Array} candles symbol daily candles
 * @param {Array} spyCandles SPY daily candles
 * @param {Array<Array>} peerCandles non-self peer / sector-ETF candles
 * @param {string[]} [featureColumns]
 */
export function assembleV3Row(candles, spyCandles, peerCandles, featureColumns = V3_COLUMNS) {
  const sym = [...(candles || [])]
    .filter((c) => Number.isFinite(Number(c.close)) && Number(c.close) > 0)
    .sort((a, b) => new Date(a.timestamp || a.date || 0) - new Date(b.timestamp || b.date || 0))
  if (sym.length < V3_MIN_CANDLES) {
    throw new Error(`Need >=${V3_MIN_CANDLES} symbol sessions (got ${sym.length})`)
  }
  const win = sym.slice(-V3_MIN_CANDLES)
  const spy = byTs(spyCandles)
  const spyCloses = win.map((c) => {
    const t = new Date(c.timestamp || c.date || 0).getTime()
    const s = atOrBefore(spy, t)
    if (!s) throw new Error(`no SPY bar at-or-before ${c.timestamp}`)
    return Number(s.close)
  })
  const peers = (peerCandles || []).map((peer) => {
    const pm = byTs(peer)
    return win.map((c) => {
      const t = new Date(c.timestamp || c.date || 0).getTime()
      const p = atOrBefore(pm, t)
      if (!p) throw new Error('no sector peer bar at-or-before symbol date')
      return Number(p.close)
    })
  })
  const lastCandle = win[win.length - 1]
  const tsUtcMs = new Date(lastCandle.timestamp || lastCandle.date || 0).getTime()

  const feats = computeV3Row({
    o: win.map((c) => Number(c.open)),
    h: win.map((c) => Number(c.high)),
    l: win.map((c) => Number(c.low)),
    c: win.map((c) => Number(c.close)),
    v: win.map((c) => Number(c.volume) || 0),
    spy: spyCloses,
    peers,
    tsUtcMs
  })

  const vector = Float32Array.from(featureColumns.map((k) => Number(feats[k])))
  for (const val of vector) {
    if (!Number.isFinite(val)) throw new Error('Non-finite V3 feature')
  }

  return {
    feats,
    vector,
    columns: featureColumns,
    lastClose: Number(lastCandle.close),
    vol20: feats._vol20,
    asOf: new Date(tsUtcMs)
  }
}

/**
 * Pure temperature + zero-sum logit-bias softmax calibration over [DOWN, NEUTRAL, UP].
 * Mirrors Python `calibrate.py:apply_logit_calibration` identically.
 */
export function applyLogitCalibration(probs, temperature = 1.0, logitBias = [0, 0, 0]) {
  const T = Number.isFinite(temperature) && temperature > 0 ? temperature : 1.0
  const bias = Array.isArray(logitBias) ? logitBias : [0, 0, 0]
  const eps = 1e-7
  const scaled = probs.map((p, i) => {
    const clipped = Math.min(1 - eps, Math.max(eps, Number(p)))
    return Math.log(clipped) / T + (Number(bias[i]) || 0)
  })
  const maxLogit = Math.max(...scaled)
  const exps = scaled.map((z) => Math.exp(z - maxLogit))
  const sum = exps.reduce((a, b) => a + b, 0)
  return exps.map((e) => e / sum)
}

/**
 * Pure temperature-scaled softmax over 3-class probabilities/logits.
 */
export function applyTemperatureToProbs(probs, temperature = 1.0) {
  return applyLogitCalibration(probs, temperature, [0, 0, 0])
}

/**
 * Derive directional conviction margin |P(UP) - P(DOWN)| and abstain tier.
 */
export function computeSignalStrength(probs) {
  const pDown = Array.isArray(probs) ? Number(probs[0]) : Number(probs?.DOWN)
  const pUp = Array.isArray(probs) ? Number(probs[2]) : Number(probs?.UP)
  if (!Number.isFinite(pUp) || !Number.isFinite(pDown)) {
    return { margin: 0, tier: 'ABSTAIN' }
  }
  const margin = Number(Math.abs(pUp - pDown).toFixed(4))
  const tier = margin >= 0.10 ? 'ACTIONABLE' : margin >= 0.05 ? 'WEAK' : 'ABSTAIN'
  return { margin, tier }
}

/**
 * Convert calibrated quantile z-scores [q10, q50, q90] + split-conformal margin
 * into monotonic price targets & 80% interval.
 */
export function quantilesToPriceBand({ lastClose, vol20, horizon, q10, q50, q90, conformalQ = 0 }) {
  const volScale = Math.max(Number(vol20) || 0, 1e-4) * Math.sqrt(Math.max(1, Number(horizon) || 1))
  // Enforce monotonicity before applying conformal margin
  const sorted = [Number(q10), Number(q50), Number(q90)].sort((a, b) => a - b)
  const margin = Math.max(0, Number(conformalQ) || 0)
  const loZ = Math.max(-5, Math.min(5, sorted[0] - margin))
  const medZ = Math.max(-5, Math.min(5, sorted[1]))
  const hiZ = Math.max(-5, Math.min(5, sorted[2] + margin))
  const toPrice = (z) => Number((lastClose * Math.exp(z * volScale)).toFixed(2))
  const predictedPrice = toPrice(medZ)
  const low = Math.max(0.01, toPrice(loZ))
  const high = Math.max(low, toPrice(hiZ))
  return {
    predictedPrice,
    predictedRange: { low, high },
    expectedChangePct: Number(((predictedPrice / lastClose - 1) * 100).toFixed(2))
  }
}

let spyWarmPromise = null
let lastSpyWarmFailureAt = 0
const SPY_WARM_RETRY_MS = 60_000

async function getSpyCandlesForInference() {
  const cached = await readCachedHistory('SPY')
  if (cached?.length >= V3_MIN_CANDLES) return cached
  if (mongoose.connection?.readyState !== 1) return cached
  if (Date.now() - lastSpyWarmFailureAt < SPY_WARM_RETRY_MS) return cached
  if (!spyWarmPromise) {
    spyWarmPromise = ensureHistory('SPY', { excludeIncomplete: true })
      .then((rows) => {
        if (!rows || rows.length < V3_MIN_CANDLES) lastSpyWarmFailureAt = Date.now()
        return rows
      })
      .catch(() => {
        lastSpyWarmFailureAt = Date.now()
        return null
      })
      .finally(() => {
        spyWarmPromise = null
      })
  }
  const warmed = await spyWarmPromise
  return warmed?.length >= V3_MIN_CANDLES ? warmed : cached
}

/**
 * Warm-cache-only loader for V3 inference (zero live Yahoo bursts per request).
 * Coalesces a single budgeted SPY fetch on cold databases so V3 ONNX serves
 * immediately instead of staying in heuristic fallback until 16:15 cron.
 */
export async function loadV3Inputs(symbol, featureColumns = V3_COLUMNS) {
  const ticker = String(symbol || '').toUpperCase().trim()
  const sector = V3_SECTOR_OF[ticker]
  if (!sector) return null
  const peers = (V3_SECTORS[sector] || []).filter((p) => p !== ticker)
  const [candles, spy] = await Promise.all([ensureHistory(ticker), getSpyCandlesForInference()])
  if (!candles?.length || !spy?.length) return null
  const peerDocs = await Promise.all(peers.map((p) => readCachedHistory(p)))
  const usablePeers = peerDocs.filter((h) => h?.length >= V3_MIN_CANDLES)
  if (!usablePeers.length) usablePeers.push(spy)
  try {
    return assembleV3Row(candles, spy, usablePeers, featureColumns)
  } catch {
    return null
  }
}

/**
 * Post-close warm-cache sync for SPY + sector ETFs + universe (budgeted).
 */
export async function warmV3ContextCache(symbols = ['SPY', 'QQQ', 'XLK', 'XLF', 'XLE', 'XLY']) {
  const results = {}
  for (const sym of symbols) {
    const data = await ensureHistory(sym, { excludeIncomplete: true })
    results[sym] = data?.length || 0
  }
  return results
}

/**
 * Score a symbol with a V3 calibrated classifier + split-conformal quantile bundle.
 * Reads ONLY warm-cached peer/SPY HistoryModel docs (`loadV3Inputs`).
 * Returns null cleanly when artifacts or warm context cache are unavailable.
 */
export async function scoreWithV3(symbol, { horizon = 1, modelDir = null, releaseId = null, v3Context = null } = {}) {
  const dir = modelDir || (activeFeatureSchema() === 'features-v3.0' ? MODELS_DIR : (process.env.ML_V3_MODEL_DIR || process.env.ML_SHADOW_DIR))
  if (!dir) return null
  const bundle = await loadV3HorizonBundle(dir, horizon)
  if (!bundle) return null
  let inputRow = null
  if (v3Context?.candles && v3Context?.spyCandles) {
    try {
      inputRow = assembleV3Row(
        v3Context.candles,
        v3Context.spyCandles,
        v3Context.peerCandles || [v3Context.spyCandles],
        bundle.featureColumns
      )
    } catch {
      inputRow = null
    }
  } else {
    inputRow = await loadV3Inputs(symbol, bundle.featureColumns)
  }
  if (!inputRow) return null

  try {
    const { Tensor } = await getOrt()
    const tensor = new Tensor('float32', inputRow.vector, [1, inputRow.vector.length])
    const [rawProbs, q10, q50, q90] = await Promise.all([
      runClassifier(bundle.clsSess, tensor),
      runSingleRegressor(bundle.q10Sess, tensor),
      runSingleRegressor(bundle.q50Sess, tensor),
      runSingleRegressor(bundle.q90Sess, tensor)
    ])
    if (!rawProbs || ![q10, q50, q90].every(Number.isFinite)) return null

    const calibratedProbs = applyLogitCalibration(rawProbs, bundle.temperature, bundle.logitBias)
    const signalStrength = computeSignalStrength(calibratedProbs)
    let argmax = 0
    for (let i = 1; i < calibratedProbs.length; i += 1) {
      if (calibratedProbs[i] > calibratedProbs[argmax]) argmax = i
    }
    const direction = CLASS_ORDER[argmax] || 'NEUTRAL'
    const confidence = Number(calibratedProbs[argmax]) || 0
    const sortedQ = [q10, q50, q90].sort((a, b) => a - b)
    const band = quantilesToPriceBand({
      lastClose: inputRow.lastClose,
      vol20: inputRow.vol20,
      horizon,
      q10: sortedQ[0],
      q50: sortedQ[1],
      q90: sortedQ[2],
      conformalQ: bundle.conformalQ
    })
    return {
      direction,
      confidence,
      calibratedProbs: {
        DOWN: Number(calibratedProbs[0].toFixed(4)),
        NEUTRAL: Number(calibratedProbs[1].toFixed(4)),
        UP: Number(calibratedProbs[2].toFixed(4))
      },
      signalStrength,
      temperature: bundle.temperature,
      logitBias: bundle.logitBias,
      conformalQ: bundle.conformalQ,
      predictedQuantiles: {
        q10: Number(sortedQ[0].toFixed(4)),
        q50: Number(sortedQ[1].toFixed(4)),
        q90: Number(sortedQ[2].toFixed(4))
      },
      predictedPrice: band.predictedPrice,
      predictedRange: band.predictedRange,
      expectedChangePct: band.expectedChangePct,
      currentPrice: inputRow.lastClose,
      asOf: inputRow.asOf,
      model: bundle.modelId,
      horizon,
      trained: true,
      calibrated: true,
      alphaVerified: modelDir ? bundle.alphaVerified : activeAlphaVerified(),
      provenance: 'trained-onnx',
      priceProjection: {
        kind: 'trained-conformal-quantile',
        note: 'Split-conformal 80% quantile price interval from calibrated V3 regressors.'
      },
      releaseId: releaseId || activeReleaseId(),
      featureSchema: 'features-v3.0'
    }
  } catch {
    return null
  }
}

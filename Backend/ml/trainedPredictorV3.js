/**
 * V3 warm-cached inference path (supports features-v3.0, temperature scaling,
 * and split-conformal quantile intervals).
 *
 * Hot-path reads ONLY warm-cached HistoryModel documents (`readCachedHistory`)
 * so `/ml-api/predict/:symbol` never bursts live Yahoo fetches for context ETFs
 * or sector peers (holding <20ms p95 latency). Context warm-sync runs post-close
 * via `warmContextCache()` in automation/scheduler.
 */
import { readCachedHistory, ensureHistory } from './history.js'
import { computeV3Row, V3_COLUMNS, V3_MIN_CANDLES } from './featuresV3.js'
import { V3_SECTOR_OF, V3_SECTORS } from './sectorMap.js'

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
 * Pure temperature-scaled softmax over 3-class probabilities/logits.
 * Mirrors Python `calibrate.py:apply_temperature_probs` identically.
 */
export function applyTemperatureToProbs(probs, temperature = 1.0) {
  const T = Number.isFinite(temperature) && temperature > 0 ? temperature : 1.0
  if (Math.abs(T - 1.0) < 1e-9) return probs
  const eps = 1e-12
  const scaled = probs.map((p) => Math.log(Math.max(eps, Number(p))) / T)
  const maxLogit = Math.max(...scaled)
  const exps = scaled.map((z) => Math.exp(z - maxLogit))
  const sum = exps.reduce((a, b) => a + b, 0)
  return exps.map((e) => e / sum)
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

/**
 * Warm-cache-only loader for V3 inference (zero live Yahoo bursts per request).
 * Returns null cleanly when SPY/sector cache is missing/cold.
 */
export async function loadV3Inputs(symbol, featureColumns = V3_COLUMNS) {
  const ticker = String(symbol || '').toUpperCase().trim()
  const sector = V3_SECTOR_OF[ticker]
  if (!sector) return null
  const peers = (V3_SECTORS[sector] || []).filter((p) => p !== ticker)
  const [candles, spy] = await Promise.all([ensureHistory(ticker), readCachedHistory('SPY')])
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

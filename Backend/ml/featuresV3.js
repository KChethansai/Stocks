/**
 * V3 point-in-time-correct features — exact JS mirror of ml/python/features_v3.py.
 * Pure math only; serving assembly lives in trainedPredictorV3.js.
 */
import { computeFeatures } from './features.js'

export const V3_MIN_CANDLES = 65

export const V3_CORE_COLUMNS = [
  'sma5_rel', 'sma20_rel', 'slope_norm', 'slope_r2', 'roc10', 'volatility', 'rsi14',
  'ret_1', 'ret_5', 'ret_20', 'gap', 'range', 'close_pos', 'rel_volume',
  'vol_5', 'vol_ratio', 'dist_high', 'dist_low', 'reversal_5_10',
  'z_ret_1', 'z_ret_5', 'z_sma20', 'atr14_rel',
  'mkt_rel_5', 'mkt_rel_10', 'beta_20', 'idio_ret_5',
  'sec_rel_10_loo', 'spy_trend_60', 'spy_vol_20', 'amihud_20'
]

export const V3_CALENDAR_COLUMNS = ['dow_sin', 'dow_cos', 'month_sin', 'month_cos']
export const V3_COLUMNS = [...V3_CORE_COLUMNS, ...V3_CALENDAR_COLUMNS]

const rel = (a, b) => (b ? a / b - 1 : NaN)
const mean = (xs) => xs.reduce((s, v) => s + v, 0) / xs.length
const std = (xs) => {
  if (xs.length < 2) return 0
  const m = mean(xs)
  return Math.sqrt(xs.reduce((s, v) => s + (v - m) ** 2, 0) / (xs.length - 1))
}
const clip = (v, lo, hi) => Math.min(hi, Math.max(lo, v))

export function computeV3Row({ o, h, l, c, v, spy, peers, tsUtcMs }) {
  for (const [k, arr] of Object.entries({ o, h, l, c, v, spy })) {
    if (!Array.isArray(arr) || arr.length < V3_MIN_CANDLES) {
      throw new Error(`Need >=${V3_MIN_CANDLES} ${k}`)
    }
  }
  if (!Array.isArray(peers) || peers.length < 1 || peers.some((p) => !Array.isArray(p) || p.length < V3_MIN_CANDLES)) {
    throw new Error(`Need >=1 peer with >=${V3_MIN_CANDLES} sessions`)
  }

  const tail = (a) => a.slice(-V3_MIN_CANDLES)
  const [O, H, L, C, V, S] = [tail(o), tail(h), tail(l), tail(c), tail(v), tail(spy)]
  const P = peers.map(tail)
  const N = V3_MIN_CANDLES
  const last = C[N - 1]
  if (!Number.isFinite(last) || last <= 0) throw new Error('Last close must be finite and > 0')

  // Core V1 features from trailing 30 closes
  const candles30 = C.slice(-30).map((close, idx) => ({
    timestamp: new Date(Date.UTC(2020, 0, 1) + idx * 86400000),
    close
  }))
  const v1 = computeFeatures(candles30)
  if (v1.insufficientData) throw new Error('insufficient v1 window')

  const ret1 = rel(C[N - 1], C[N - 2])
  const ret5 = rel(C[N - 1], C[N - 6])
  const ret20 = rel(C[N - 1], C[N - 21])
  const gap = rel(O[N - 1], C[N - 2])
  const range = (H[N - 1] - L[N - 1]) / last
  const closePos = H[N - 1] > L[N - 1] ? (last - L[N - 1]) / (H[N - 1] - L[N - 1]) : 0.5
  const vMean = mean(V.slice(N - 21, N - 1))
  const relVolume = vMean > 0 ? clip(V[N - 1] / vMean, 0, 8) : 1.0

  const r1 = []
  for (let i = 1; i < N; i += 1) {
    r1.push(C[i - 1] > 0 ? (C[i] - C[i - 1]) / C[i - 1] : NaN)
  }
  const r1Fin = r1.filter(Number.isFinite)
  const vol5 = std(r1Fin.slice(-5))
  const vol20 = std(r1Fin.slice(-20))
  const volRatio = vol20 > 0 ? vol5 / vol20 : 1.0

  const distHigh = rel(last, Math.max(...H.slice(N - 21, N - 1)))
  const distLow = rel(last, Math.min(...L.slice(N - 21, N - 1)))
  const reversal510 = rel(C[N - 6], C[N - 11])

  const volFloor = Math.max(vol20, 1e-4)
  const zRet1 = clip(ret1 / volFloor, -8, 8)
  const zRet5 = clip(ret5 / (volFloor * Math.sqrt(5)), -8, 8)
  const c20 = C.slice(N - 20)
  const sma20 = mean(c20)
  const std20 = std(c20)
  const zSma20 = clip((last - sma20) / Math.max(std20, 1e-4 * last), -6, 6)

  let trSum = 0
  for (let i = N - 14; i < N; i += 1) {
    const prevC = C[i - 1]
    trSum += Math.max(H[i] - L[i], Math.abs(H[i] - prevC), Math.abs(L[i] - prevC))
  }
  const atr14Rel = (trSum / 14) / last

  const sR1 = []
  for (let i = 1; i < N; i += 1) {
    sR1.push(S[i - 1] > 0 ? (S[i] - S[i - 1]) / S[i - 1] : NaN)
  }
  const sym20 = r1.slice(-20)
  const spy20 = sR1.slice(-20)
  const pairs = []
  for (let i = 0; i < 20; i += 1) {
    if (Number.isFinite(sym20[i]) && Number.isFinite(spy20[i])) pairs.push([sym20[i], spy20[i]])
  }
  let beta20 = 1.0
  if (pairs.length >= 10) {
    const mxMean = mean(pairs.map((p) => p[1]))
    const sxMean = mean(pairs.map((p) => p[0]))
    let cov = 0
    let varM = 0
    for (const [sx, mx] of pairs) {
      cov += (mx - mxMean) * (sx - sxMean)
      varM += (mx - mxMean) ** 2
    }
    beta20 = varM > 1e-12 ? clip(cov / varM, -3, 4) : 1.0
  }

  const spyRet5 = rel(S[N - 1], S[N - 6])
  const spyRet10 = rel(S[N - 1], S[N - 11])
  const cRet10 = rel(C[N - 1], C[N - 11])
  const mktRel5 = ret5 - spyRet5
  const mktRel10 = cRet10 - spyRet10
  const idioRet5 = ret5 - beta20 * spyRet5

  const peerRet10 = P.map((p) => rel(p[N - 1], p[N - 11])).filter(Number.isFinite).sort((a, b) => a - b)
  const secMed = peerRet10.length
    ? peerRet10.length % 2
      ? peerRet10[(peerRet10.length - 1) / 2]
      : (peerRet10[peerRet10.length / 2 - 1] + peerRet10[peerRet10.length / 2]) / 2
    : spyRet10
  const secRel10Loo = cRet10 - secMed

  const spyTrend60 = S[N - 1] / mean(S.slice(N - 60)) - 1
  const spyVol20 = std(sR1.slice(-20).filter(Number.isFinite))

  const amihudTerms = []
  for (let i = N - 20; i < N; i += 1) {
    const dv = C[i] * V[i]
    if (dv > 0 && C[i - 1] > 0) {
      amihudTerms.push((Math.abs(C[i] / C[i - 1] - 1) / dv) * 1e9)
    }
  }
  const amihud20 = amihudTerms.length ? Math.log1p(mean(amihudTerms)) : 0

  const dt = new Date(Number(tsUtcMs))
  const jsDow = dt.getUTCDay()
  const jsMonth = dt.getUTCMonth()
  const dowSin = Math.sin((2 * Math.PI * jsDow) / 7)
  const dowCos = Math.cos((2 * Math.PI * jsDow) / 7)
  const monthSin = Math.sin((2 * Math.PI * jsMonth) / 12)
  const monthCos = Math.cos((2 * Math.PI * jsMonth) / 12)

  return {
    sma5_rel: v1.sma5 / last - 1,
    sma20_rel: v1.sma20 / last - 1,
    slope_norm: v1.emaTrendSlope / last,
    slope_r2: v1.slopeR2,
    roc10: v1.roc10,
    volatility: v1.volatility,
    rsi14: Number.isFinite(v1.rsi14) ? v1.rsi14 / 100 : 0.5,
    ret_1: ret1,
    ret_5: ret5,
    ret_20: ret20,
    gap,
    range,
    close_pos: closePos,
    rel_volume: relVolume,
    vol_5: vol5,
    vol_ratio: volRatio,
    dist_high: distHigh,
    dist_low: distLow,
    reversal_5_10: reversal510,
    z_ret_1: zRet1,
    z_ret_5: zRet5,
    z_sma20: zSma20,
    atr14_rel: atr14Rel,
    mkt_rel_5: mktRel5,
    mkt_rel_10: mktRel10,
    beta_20: beta20,
    idio_ret_5: idioRet5,
    sec_rel_10_loo: secRel10Loo,
    spy_trend_60: spyTrend60,
    spy_vol_20: spyVol20,
    amihud_20: amihud20,
    dow_sin: dowSin,
    dow_cos: dowCos,
    month_sin: monthSin,
    month_cos: monthCos,
    _vol20: vol20
  }
}

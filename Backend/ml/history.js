import YahooFinance from 'yahoo-finance2'
import { historyModel } from '../models/HistoryModel.js'
import { withProviderBudget } from '../services/providerBudget.js'
import { lastCompletedUsSession, usSessionDate } from '../services/sessionClock.js'

/**
 * Single owner of OHLC history reads for the ML layer.
 * Routes provider calls through `withProviderBudget`, preserves full float
 * precision for Python↔JS parity, and quarantines uncompleted intraday bars.
 */
const yahooFinance = new YahooFinance({
  suppressNotices: ['yahooSurvey']
})

const HISTORY_CACHE_TTL_MS = 24 * 60 * 60 * 1000
const HISTORY_WINDOW_DAYS = 730

/** Minimum candles the feature layer needs before it will emit a feature set. */
export const MIN_HISTORY_CANDLES = 30

/**
 * Drop any candle belonging to a US session newer than the last completed
 * session (mirrors `ml/python/refresh.py` quarantine of partial intraday bars).
 */
export function filterCompletedSessions(candles, now = new Date()) {
  if (!Array.isArray(candles) || candles.length === 0) return []
  const cutoff = lastCompletedUsSession(now)
  if (!cutoff) return candles
  return candles.filter((c) => {
    const dt = new Date(c.timestamp || c.date || 0)
    const sessionStr = usSessionDate(dt)
    return sessionStr !== null && sessionStr <= cutoff
  })
}

/**
 * Detect abrupt single-session close jumps (> threshold, default 35%) that may
 * signal an unadjusted split mismatch inside cached history.
 */
export function detectSplitDiscontinuity(candles, threshold = 0.35) {
  if (!Array.isArray(candles) || candles.length < 2) return []
  const flags = []
  for (let i = 1; i < candles.length; i += 1) {
    const prev = Number(candles[i - 1]?.close)
    const curr = Number(candles[i]?.close)
    if (prev > 0 && curr > 0) {
      const rel = Math.abs(curr / prev - 1)
      if (rel > threshold) {
        flags.push({ index: i, timestamp: candles[i].timestamp, relChange: rel })
      }
    }
  }
  return flags
}

/**
 * Read cached OHLC history ONLY (zero network calls; <20ms hot path for V3
 * context symbols like SPY/sector peers).
 */
export async function readCachedHistory(symbol, { excludeIncomplete = true, now = new Date() } = {}) {
  const cached = await historyModel.findOne({ symbol }).lean()
  if (!cached?.data?.length) return null
  const rows = excludeIncomplete ? filterCompletedSessions(cached.data, now) : cached.data
  return rows.length ? rows : null
}

/**
 * Return cached OHLC candles for a symbol, refreshing via `withProviderBudget`
 * when stale or split-discontinuous. Never throws — returns `null` when no data
 * can be produced at all.
 *
 * @param {string} symbol uppercase ticker
 * @param {{excludeIncomplete?: boolean, forceRefresh?: boolean, now?: Date}} [options]
 * @returns {Promise<Array<{timestamp: Date, open: number, high: number, low: number, close: number, volume: number}>|null>}
 */
export async function ensureHistory(symbol, options = {}) {
  const { excludeIncomplete = true, forceRefresh = false, now = new Date() } = options
  const cached = await historyModel.findOne({ symbol }).lean()
  const nowMs = now.getTime()

  const cachedRows = cached?.data || []
  const splitFlags = detectSplitDiscontinuity(cachedRows)
  const cachedIsUsable =
    !forceRefresh &&
    cachedRows.length >= MIN_HISTORY_CANDLES &&
    nowMs - new Date(cached.updatedAt).getTime() < HISTORY_CACHE_TTL_MS &&
    splitFlags.length === 0

  if (cachedIsUsable) {
    return excludeIncomplete ? filterCompletedSessions(cachedRows, now) : cachedRows
  }

  const period2 = new Date(nowMs)
  const period1 = new Date(nowMs)
  period1.setDate(period1.getDate() - HISTORY_WINDOW_DAYS)

  const budget = await withProviderBudget(
    () =>
      yahooFinance.historical(symbol, {
        period1: period1.toISOString().split('T')[0],
        period2: period2.toISOString().split('T')[0],
        interval: '1d'
      }),
    nowMs
  )

  if (!budget.ok) {
    console.warn(`[ML] History fetch skipped/failed for ${symbol} (${budget.reason}): ${budget.error?.message || ''}`)
    const fallback = cachedRows.length ? cachedRows : null
    return fallback && excludeIncomplete ? filterCompletedSessions(fallback, now) : fallback
  }

  const rawData = budget.value || []
  const data = rawData
    .filter((d) => Number.isFinite(Number(d.open)) && Number.isFinite(Number(d.high)) && Number.isFinite(Number(d.low)) && Number.isFinite(Number(d.close)) && Number(d.close) > 0)
    .map((d) => ({
      timestamp: new Date(d.date),
      open: Number(d.open),
      high: Number(d.high),
      low: Number(d.low),
      close: Number(d.close),
      volume: Math.max(0, Number(d.volume || 0))
    }))
    .sort((a, b) => a.timestamp - b.timestamp)

  if (data.length > 0) {
    await historyModel.findOneAndUpdate(
      { symbol },
      { symbol, data, updatedAt: new Date(nowMs) },
      { upsert: true, new: true }
    )
    return excludeIncomplete ? filterCompletedSessions(data, now) : data
  }

  const fallback = cachedRows.length ? cachedRows : null
  return fallback && excludeIncomplete ? filterCompletedSessions(fallback, now) : fallback
}

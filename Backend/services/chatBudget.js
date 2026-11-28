/**
 * Per-user daily chat turn cap and in-flight single-concurrency guard.
 */

const dailyTurns = new Map()
const inFlightUsers = new Set()

const utcDayKey = (userId) => {
  const now = new Date()
  return `${userId}:${now.toISOString().slice(0, 10)}`
}

export const dailyChatLimit = () => {
  const n = Number.parseInt(process.env.CHAT_DAILY_MAX_TURNS, 10)
  return Number.isInteger(n) && n > 0 ? n : 40
}

export function resetChatBudgets() {
  dailyTurns.clear()
  inFlightUsers.clear()
}

export function tryAcquireChatTurn(userId) {
  const id = String(userId || '')
  if (!id) return { ok: false, status: 401, reason: 'UNAUTHORIZED' }
  if (inFlightUsers.has(id)) {
    return { ok: false, status: 429, reason: 'CHAT_CONCURRENT_REQUEST' }
  }
  const key = utcDayKey(id)
  const count = dailyTurns.get(key) || 0
  const cap = dailyChatLimit()
  if (count >= cap) {
    return { ok: false, status: 429, reason: 'CHAT_DAILY_QUOTA_EXCEEDED', remaining: 0 }
  }
  inFlightUsers.add(id)
  return {
    ok: true,
    remaining: cap - count - 1,
    commit: () => {
      dailyTurns.set(key, (dailyTurns.get(key) || 0) + 1)
    },
    release: () => {
      inFlightUsers.delete(id)
    }
  }
}

/**
 * Bounded LRU in-memory cache with optional TTL helper for read-heavy endpoints.
 */
export function createLruCache({ max = 500 } = {}) {
  const cap = Math.max(1, Number(max) || 500)
  const map = new Map()
  return {
    get(key) {
      if (!map.has(key)) return undefined
      const val = map.get(key)
      map.delete(key)
      map.set(key, val)
      return val
    },
    set(key, value) {
      if (map.has(key)) map.delete(key)
      map.set(key, value)
      while (map.size > cap) {
        const oldestKey = map.keys().next().value
        map.delete(oldestKey)
      }
      return this
    },
    delete(key) {
      return map.delete(key)
    },
    clear() {
      map.clear()
    },
    get size() {
      return map.size
    }
  }
}

const store = createLruCache({ max: 500 })

export const cached = async (key, ttlMs, loader) => {
  const now = Date.now()
  const hit = store.get(key)
  if (hit && now - hit.at < ttlMs) return hit.value

  const value = await loader()
  store.set(key, { at: now, value })
  return value
}

export const invalidateCache = (key) => store.delete(key)

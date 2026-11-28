import test from 'node:test'
import assert from 'node:assert/strict'
import exp from 'express'
import cookieParser from 'cookie-parser'
import jwt from 'jsonwebtoken'

process.env.DB_URL ||= 'mongodb://localhost:27017/marketforge_unit_test'
process.env.SECRET_KEY ||= 'unit-test-secret-key'
process.env.NODE_ENV ||= 'test'

const { env } = await import('../config/env.js')
const { rejectUnsafePayload, stateChangingOriginGuard } = await import('../config/security.js')
const { createChatRouter } = await import('../APIs/ChatAPI.js')
const { resetChatBudgets } = await import('../services/chatBudget.js')

const makeMemoryStore = () => {
  const store = new Map()
  let seq = 1
  const queryable = (list) => ({
    select() { return this },
    sort() { return this },
    limit() { return this },
    lean: async () => list
  })
  return {
    async create(doc) {
      const id = `${seq}`.padStart(24, 'b')
      seq += 1
      const rec = {
        ...doc,
        _id: id,
        messages: [...(doc.messages || [])],
        createdAt: new Date(),
        updatedAt: new Date(),
        async save() {
          this.updatedAt = new Date()
          store.set(this._id, this)
        }
      }
      store.set(id, rec)
      return rec
    },
    find(filter) {
      const list = [...store.values()].filter((s) => String(s.userId) === String(filter.userId))
      return queryable(list)
    },
    findOne(filter) {
      const rec = store.get(String(filter._id))
      const match = rec && String(rec.userId) === String(filter.userId) ? rec : null
      return Object.assign(Promise.resolve(match), { lean: async () => match })
    },
    async findOneAndDelete(filter) {
      const rec = store.get(String(filter._id))
      if (!rec || String(rec.userId) !== String(filter.userId)) return null
      store.delete(rec._id)
      return rec
    }
  }
}

test('ChatAPI security boundaries: auth, CSRF origin, unsafe payload, CRUD, and rate/quota cap', async () => {
  resetChatBudgets()
  const store = makeMemoryStore()
  const router = createChatRouter({
    chatSessionModel: store,
    invokeLlm: async () => ({ ok: false, fallbackReason: 'no-api-key' }),
    stockModel: {
      findOne: () => ({ lean: async () => ({ symbol: 'AAPL', name: 'Apple Inc.', price: 225, changePercent: 1.2, sector: 'Technology', source: 'yahoo' }) }),
      find: () => ({ select: () => ({ lean: async () => [] }), lean: async () => [] })
    },
    userModel: { findById: () => ({ select: () => ({ lean: async () => ({ username: 'alice', balance: 50000 }) }) }) },
    portfolioModel: { findOne: () => ({ lean: async () => ({ holdings: [] }) }) }
  })

  const app = exp()
  app.use(cookieParser())
  app.use(exp.json({ limit: '20kb' }))
  app.use(stateChangingOriginGuard)
  app.use(rejectUnsafePayload)
  app.use('/chat-api', router)

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s))
  })
  const port = server.address().port
  const base = `http://127.0.0.1:${port}/chat-api`
  const token = jwt.sign({ id: '65f000000000000000000001', role: 'USER' }, env.secretKey)
  const otherToken = jwt.sign({ id: '65f000000000000000000002', role: 'USER' }, env.secretKey)

  try {
    // 1. Unauthenticated -> 401
    const unauth = await fetch(`${base}/sessions`)
    assert.equal(unauth.status, 401)

    // 2. Cross-origin POST -> 403
    const evilOrigin = await fetch(`${base}/message`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: `token=${token}`,
        Origin: 'https://evil.example.com'
      },
      body: JSON.stringify({ message: 'hi' })
    })
    assert.equal(evilOrigin.status, 403)

    // 3. Mongo operator injection -> 400
    const unsafe = await fetch(`${base}/message`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: `token=${token}` },
      body: JSON.stringify({ message: { $gt: '' } })
    })
    assert.equal(unsafe.status, 400)

    // 4. Valid grounded POST -> 200
    const okPost = await fetch(`${base}/message`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: `token=${token}` },
      body: JSON.stringify({ message: 'Quote for AAPL and my portfolio', contextSymbol: 'AAPL' })
    })
    assert.equal(okPost.status, 200)
    const body = await okPost.json()
    assert.ok(body.sessionId)
    assert.match(body.reply.content, /AAPL/)
    assert.equal(body.reply.degraded, true)

    // 5. Session isolation (other user cannot read/delete)
    const idorRead = await fetch(`${base}/sessions/${body.sessionId}`, {
      headers: { Cookie: `token=${otherToken}` }
    })
    assert.equal(idorRead.status, 404)

    // 6. List + Delete own session -> 200
    const listRes = await fetch(`${base}/sessions`, { headers: { Cookie: `token=${token}` } })
    assert.equal(listRes.status, 200)
    const listJson = await listRes.json()
    assert.equal(listJson.sessions.length, 1)

    const delRes = await fetch(`${base}/sessions/${body.sessionId}`, {
      method: 'DELETE',
      headers: { Cookie: `token=${token}` }
    })
    assert.equal(delRes.status, 200)

    // 7. Quota exhaustion -> 429
    process.env.CHAT_DAILY_MAX_TURNS = '1'
    const quotaFail = await fetch(`${base}/message`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: `token=${token}` },
      body: JSON.stringify({ message: 'AAPL price' })
    })
    assert.equal(quotaFail.status, 429)
  } finally {
    delete process.env.CHAT_DAILY_MAX_TURNS
    resetChatBudgets()
    await new Promise((resolve) => server.close(resolve))
  }
})

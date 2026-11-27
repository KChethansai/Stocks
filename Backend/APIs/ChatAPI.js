import exp from 'express'
import rateLimit from 'express-rate-limit'
import { verifyToken } from '../middlewares/verifyToken.js'
import { chatSessionModel } from '../models/ChatSessionModel.js'
import { runChatTurn } from '../services/chatService.js'
import { tryAcquireChatTurn } from '../services/chatBudget.js'

const isObjectId = (value) => /^[a-fA-F0-9]{24}$/.test(value || '')

export function createChatRouter(deps = {}) {
  const router = exp.Router()
  const sessionModel = deps.chatSessionModel || chatSessionModel
  const turnRunner = deps.runChatTurn || runChatTurn
  const acquireTurn = deps.tryAcquireChatTurn || tryAcquireChatTurn

  const chatLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: Number(process.env.CHAT_RATE_LIMIT_MAX) || 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: 'Too many copilot messages, please try again later' }
  })

  router.use(verifyToken('USER'))

  router.post('/message', chatLimiter, async (req, res, next) => {
    const budget = acquireTurn(req.user.id)
    if (!budget.ok) {
      return res.status(budget.status || 429).json({
        message:
          budget.reason === 'CHAT_DAILY_QUOTA_EXCEEDED'
            ? 'Daily copilot turn limit reached. Try again tomorrow.'
            : 'Another copilot request is already running. Please wait.',
        reason: budget.reason
      })
    }

    try {
      const { sessionId = null, message, contextSymbol = null } = req.body || {}
      if (sessionId !== null && sessionId !== undefined && !isObjectId(String(sessionId))) {
        return res.status(400).json({ message: 'Invalid session id' })
      }
      if (typeof message !== 'string') {
        return res.status(400).json({ message: 'Message must be a string' })
      }

      const result = await turnRunner({
        userId: req.user.id,
        sessionId: sessionId ? String(sessionId) : null,
        message,
        contextSymbol: typeof contextSymbol === 'string' ? contextSymbol : null,
        deps
      })

      if (!result.ok) {
        return res.status(result.status || 400).json({ message: result.error })
      }
      budget.commit()
      return res.status(200).json({
        message: 'Reply generated',
        sessionId: result.sessionId,
        title: result.title,
        reply: result.message,
        messagesCount: result.messagesCount,
        remainingTurnsToday: budget.remaining
      })
    } catch (err) {
      next(err)
    } finally {
      budget.release()
    }
  })

  router.get('/sessions', async (req, res, next) => {
    try {
      const rows = await sessionModel
        .find({ userId: req.user.id })
        .select('title contextSymbol messages createdAt updatedAt')
        .sort({ updatedAt: -1 })
        .limit(20)
        .lean()
      const sessions = rows.map((s) => ({
        _id: s._id,
        title: s.title,
        contextSymbol: s.contextSymbol || null,
        messagesCount: Array.isArray(s.messages) ? s.messages.length : 0,
        updatedAt: s.updatedAt,
        createdAt: s.createdAt
      }))
      return res.status(200).json({ sessions })
    } catch (err) {
      next(err)
    }
  })

  router.get('/sessions/:id', async (req, res, next) => {
    try {
      if (!isObjectId(req.params.id)) {
        return res.status(400).json({ message: 'Invalid session id' })
      }
      const session = await sessionModel
        .findOne({ _id: req.params.id, userId: req.user.id })
        .lean()
      if (!session) {
        return res.status(404).json({ message: 'Chat session not found' })
      }
      return res.status(200).json({ session })
    } catch (err) {
      next(err)
    }
  })

  router.delete('/sessions/:id', async (req, res, next) => {
    try {
      if (!isObjectId(req.params.id)) {
        return res.status(400).json({ message: 'Invalid session id' })
      }
      const deleted = await sessionModel.findOneAndDelete({
        _id: req.params.id,
        userId: req.user.id
      })
      if (!deleted) {
        return res.status(404).json({ message: 'Chat session not found' })
      }
      return res.status(200).json({ message: 'Chat session deleted' })
    } catch (err) {
      next(err)
    }
  })

  return router
}

export const chatApp = createChatRouter()

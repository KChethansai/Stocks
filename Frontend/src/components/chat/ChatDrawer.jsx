import { useEffect, useRef, useState } from 'react'
import {
  Sparkles,
  Send,
  Trash2,
  Plus,
  ArrowUpRight,
  AlertTriangle
} from 'lucide-react'
import toast from 'react-hot-toast'
import { Dialog } from '../ui/Dialog'
import { Button } from '../ui/Button'
import {
  sendChatMessage,
  fetchChatSessions,
  fetchChatSession,
  deleteChatSession
} from './chatApi'

function renderFormattedLines(content) {
  return String(content || '')
    .split(/\n{2,}/)
    .filter(Boolean)
    .map((block, idx) => (
      <p key={idx} className="whitespace-pre-wrap text-xs leading-relaxed text-[var(--ivory)]">
        {block}
      </p>
    ))
}

export default function ChatDrawer({ open, onClose, contextSymbol = null, onOpenTrade }) {
  const [sessions, setSessions] = useState([])
  const [activeSessionId, setActiveSessionId] = useState(null)
  const [messages, setMessages] = useState([])
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const logEndRef = useRef(null)

  const starters = contextSymbol
    ? [
        `Quote, forecast & accuracy for ${contextSymbol}`,
        `Latest news for ${contextSymbol}`,
        `Draft a 2 share BUY ticket for ${contextSymbol}`,
        'Analyze my portfolio allocation'
      ]
    : [
        'Analyze my portfolio allocation',
        'Top market gainers and losers',
        'Model forecast accuracy and drift status',
        'Latest general market news'
      ]

  useEffect(() => {
    if (!open) return
    let cancelled = false
    fetchChatSessions()
      .then((list) => {
        if (!cancelled) setSessions(list)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [open])

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, open])

  const startNewChat = () => {
    setActiveSessionId(null)
    setMessages([])
    setError('')
  }

  const loadSession = async (id) => {
    setError('')
    try {
      const sess = await fetchChatSession(id)
      setActiveSessionId(sess._id)
      setMessages(sess.messages || [])
    } catch (err) {
      setError(err.response?.data?.message || 'Could not load conversation')
    }
  }

  const handleDeleteSession = async (id) => {
    try {
      await deleteChatSession(id)
      setSessions((prev) => prev.filter((s) => s._id !== id))
      if (activeSessionId === id) startNewChat()
      toast.success('Conversation deleted')
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not delete conversation')
    }
  }

  const submitPrompt = async (promptText) => {
    const clean = String(promptText ?? input).trim()
    if (!clean || sending) return
    setError('')
    setSending(true)
    const optimisticUser = { role: 'user', content: clean, createdAt: new Date().toISOString() }
    setMessages((prev) => [...prev, optimisticUser])
    if (promptText == null) setInput('')

    try {
      const res = await sendChatMessage({
        sessionId: activeSessionId,
        message: clean,
        contextSymbol
      })
      setActiveSessionId(res.sessionId)
      setMessages((prev) => [...prev, res.reply])
      fetchChatSessions().then(setSessions).catch(() => {})
    } catch (err) {
      const msg = err.response?.data?.message || 'Copilot request failed'
      setError(msg)
      setMessages((prev) => prev.slice(0, -1))
      if (promptText == null) setInput(clean)
    } finally {
      setSending(false)
    }
  }

  const handleTradeAction = (action) => {
    if (!action || action.type !== 'OPEN_TRADE_TICKET' || !onOpenTrade) return
    onClose?.()
    onOpenTrade({ symbol: action.symbol, price: action.estimatedPrice }, action.side)
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      side="right"
      ariaLabel="MarketForge Copilot"
      title={
        <span className="inline-flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-[var(--brass)]" strokeWidth={1.75} aria-hidden="true" />
          <span>MarketForge Copilot</span>
          {contextSymbol && (
            <span className="rounded-md border border-[var(--brass)]/35 bg-[rgba(201,169,110,0.12)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--brass)]">
              {contextSymbol}
            </span>
          )}
        </span>
      }
      description="Grounded read-only assistant over your paper portfolio, quotes, news, and ML telemetry."
      className="flex flex-col"
    >
      <div className="flex h-full min-h-[60vh] flex-col gap-3">
        {/* Session Bar */}
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-[rgba(255,255,255,0.08)]">
          <Button type="button" variant="outline" size="sm" onClick={startNewChat}>
            <Plus className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
            <span>New chat</span>
          </Button>

          <div className="flex items-center gap-2">
            {sessions.length > 0 && (
              <select
                aria-label="Recent conversations"
                value={activeSessionId || ''}
                onChange={(e) => (e.target.value ? loadSession(e.target.value) : startNewChat())}
                className="max-w-[180px] rounded-lg border border-[rgba(255,255,255,0.1)] bg-[#181B1F] px-2.5 py-1.5 text-xs text-[var(--ivory)] focus:border-[var(--brass)] focus:outline-none"
              >
                <option value="">Recent sessions ({sessions.length})</option>
                {sessions.map((s) => (
                  <option key={s._id} value={s._id}>
                    {s.title} ({s.messagesCount})
                  </option>
                ))}
              </select>
            )}
            {activeSessionId && (
              <button
                type="button"
                onClick={() => handleDeleteSession(activeSessionId)}
                aria-label="Delete conversation"
                className="rounded-lg border border-[rgba(255,255,255,0.08)] p-1.5 text-[var(--stone)] transition hover:border-[var(--loss)]/40 hover:text-[var(--loss)]"
              >
                <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {/* Message Log */}
        <div
          role="log"
          aria-live="polite"
          aria-label="Copilot conversation"
          className="flex-1 space-y-3 overflow-y-auto pr-1"
        >
          {messages.length === 0 && (
            <div className="space-y-3 py-4">
              <p className="text-xs text-[var(--stone)]">
                Ask about cached market quotes, your holdings, prediction accuracy, headlines, or prepare a paper-trade ticket.
              </p>
              <div className="grid grid-cols-1 gap-2">
                {starters.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => submitPrompt(prompt)}
                    className="rounded-xl border border-[rgba(255,255,255,0.08)] bg-[#181B1F]/70 px-3 py-2 text-left text-xs text-[var(--ivory)] transition hover:border-[var(--brass)]/45 hover:bg-[#181B1F]"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((msg, i) => {
            const isUser = msg.role === 'user'
            return (
              <div
                key={`${msg.role}-${i}`}
                className={`rounded-xl border p-3 ${
                  isUser
                    ? 'ml-6 border-[var(--brass)]/25 bg-[rgba(201,169,110,0.08)]'
                    : 'mr-2 border-[rgba(255,255,255,0.08)] bg-[#181B1F]'
                }`}
              >
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--stone)]">
                    {isUser ? 'You' : 'Copilot'}
                  </span>
                  {!isUser && msg.degraded && (
                    <span className="rounded border border-[rgba(255,255,255,0.12)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--stone)]">
                      Tool-only mode
                    </span>
                  )}
                </div>

                <div className="space-y-2">{renderFormattedLines(msg.content)}</div>

                {!isUser && Array.isArray(msg.citations) && msg.citations.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {msg.citations.map((c, idx) => (
                      <span
                        key={`${c.label}-${idx}`}
                        className="rounded-md border border-[rgba(255,255,255,0.08)] bg-[#111316] px-2 py-0.5 font-mono text-[10px] text-[var(--stone)]"
                      >
                        {c.label}
                        {c.provenance ? ` · ${c.provenance}` : ''}
                      </span>
                    ))}
                  </div>
                )}

                {!isUser && msg.action?.type === 'OPEN_TRADE_TICKET' && (
                  <div className="mt-3 pt-2 border-t border-[rgba(255,255,255,0.08)]">
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      onClick={() => handleTradeAction(msg.action)}
                    >
                      <span>
                        Review in Trade Ticket ({msg.action.side} {msg.action.quantity} {msg.action.symbol})
                      </span>
                      <ArrowUpRight className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                    </Button>
                  </div>
                )}
              </div>
            )
          })}

          {sending && (
            <div className="rounded-xl border border-[rgba(255,255,255,0.08)] bg-[#181B1F] p-3 text-xs text-[var(--stone)] animate-pulse">
              Querying grounded MarketForge data…
            </div>
          )}
          <div ref={logEndRef} />
        </div>

        {error && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-lg border border-[rgba(229,115,115,0.35)] bg-[rgba(229,115,115,0.08)] px-3 py-2 text-xs text-[var(--loss)]"
          >
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {/* Composer */}
        <form
          onSubmit={(e) => {
            e.preventDefault()
            submitPrompt()
          }}
          className="space-y-2 border-t border-[rgba(255,255,255,0.08)] pt-3"
        >
          <div className="flex items-end gap-2">
            <textarea
              data-autofocus
              rows={2}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  submitPrompt()
                }
              }}
              placeholder="Ask about quotes, holdings, ML forecasts, or news…"
              aria-label="Ask MarketForge Copilot"
              className="flex-1 resize-none rounded-xl border border-[rgba(255,255,255,0.1)] bg-[#181B1F] px-3 py-2 text-xs text-[var(--ivory)] placeholder:text-[var(--stone-muted)] focus:border-[var(--brass)] focus:outline-none"
            />
            <Button type="submit" variant="primary" size="md" disabled={sending || !input.trim()} aria-label="Send message">
              <Send className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
            </Button>
          </div>
          <p className="text-[10px] font-mono text-[var(--stone-muted)]">
            Grounded read-only paper-trading assistant · Not financial advice · Sessions expire in 7 days.
          </p>
        </form>
      </div>
    </Dialog>
  )
}

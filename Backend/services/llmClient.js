/**
 * Provider-agnostic native fetch LLM client.
 * Supports OpenAI-compatible (deepseek-flash / deepseek-chat / OpenAI / local)
 * and Gemini REST APIs, with circuit-breaker + explicit thinking suppression.
 */

const CIRCUIT_FAIL_THRESHOLD = 3
const CIRCUIT_OPEN_MS = 60_000

const circuit = {
  failures: 0,
  openUntil: 0
}

export function resetLlmCircuit() {
  circuit.failures = 0
  circuit.openUntil = 0
}

const VALID_THINKING_LEVELS = new Set(['minimal', 'low', 'medium', 'high'])

export function getLlmConfig() {
  const provider = String(process.env.LLM_PROVIDER || 'openai-compatible').toLowerCase().trim()
  const apiKey = String(process.env.LLM_API_KEY || '').trim()
  const baseUrl = String(process.env.LLM_BASE_URL || (provider === 'gemini'
    ? 'https://generativelanguage.googleapis.com/v1beta'
    : 'https://api.deepseek.com/v1')).replace(/\/+$/, '')
  const model = String(process.env.LLM_MODEL || (provider === 'gemini' ? 'gemini-4-hydrogen' : 'deepseek-chat')).trim()
  const rawThinking = String(process.env.LLM_THINKING_LEVEL || 'low').toLowerCase().trim()
  const thinkingLevel = VALID_THINKING_LEVELS.has(rawThinking) ? rawThinking : 'low'
  const timeoutMs = Math.min(25_000, Math.max(2000, Number(process.env.LLM_TIMEOUT_MS) || 12_000))
  return { provider, apiKey, baseUrl, model, thinkingLevel, timeoutMs }
}

function recordFailure() {
  circuit.failures += 1
  if (circuit.failures >= CIRCUIT_FAIL_THRESHOLD) {
    circuit.openUntil = Date.now() + CIRCUIT_OPEN_MS
  }
}

function recordSuccess() {
  circuit.failures = 0
  circuit.openUntil = 0
}

async function callOpenAiCompatible({ cfg, messages, tools, fetchImpl }) {
  const body = {
    model: cfg.model,
    messages,
    temperature: 0.2,
    max_tokens: 900,
    tools: tools.map((t) => ({ type: 'function', function: t })),
    tool_choice: 'auto'
  }
  // Explicitly disable chain-of-thought reasoning latency when using thinking-capable models
  if (/deepseek|reasoner|thinking/i.test(cfg.model)) {
    body.thinking = { type: 'disabled' }
  }
  const res = await fetchImpl(`${cfg.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${cfg.apiKey}`
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(cfg.timeoutMs)
  })
  if (!res.ok) throw new Error(`LLM HTTP ${res.status}`)
  const json = await res.json()
  const msg = json?.choices?.[0]?.message
  if (!msg) throw new Error('Empty LLM response')
  const toolCalls = Array.isArray(msg.tool_calls)
    ? msg.tool_calls.map((tc) => {
        let parsed = {}
        try {
          parsed = JSON.parse(tc.function?.arguments || '{}')
        } catch {
          parsed = {}
        }
        return { id: tc.id || `call_${Math.random().toString(36).slice(2)}`, name: tc.function?.name, args: parsed }
      })
    : []
  return {
    content: typeof msg.content === 'string' ? msg.content : '',
    toolCalls
  }
}

async function callGemini({ cfg, messages, tools, fetchImpl }) {
  const systemMsg = messages.find((m) => m.role === 'system')?.content || ''
  const contents = messages
    .filter((m) => m.role !== 'system')
    .map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: typeof m.content === 'string' ? m.content : JSON.stringify(m.content) }]
    }))

  const generationConfig = { temperature: 0.2, maxOutputTokens: 900 }
  // Include thinkingConfig on Gemini 2.5+ / 3+ / gemini-4-hydrogen models; omit on legacy models
  if (/hydrogen|gemini-[234]\./i.test(cfg.model) && !/gemini-2\.0|gemini-1\./i.test(cfg.model)) {
    generationConfig.thinkingConfig = { thinkingLevel: cfg.thinkingLevel }
  }

  const body = {
    systemInstruction: systemMsg ? { parts: [{ text: systemMsg }] } : undefined,
    contents,
    tools: [{ functionDeclarations: tools }],
    generationConfig
  }
  const res = await fetchImpl(`${cfg.baseUrl}/models/${encodeURIComponent(cfg.model)}:generateContent`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': cfg.apiKey
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(cfg.timeoutMs)
  })
  if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`)
  const json = await res.json()
  const parts = json?.candidates?.[0]?.content?.parts || []
  const toolCalls = []
  const textParts = []
  for (const p of parts) {
    if (p.functionCall) {
      toolCalls.push({
        id: `gem_${Math.random().toString(36).slice(2)}`,
        name: p.functionCall.name,
        args: p.functionCall.args || {}
      })
    } else if (typeof p.text === 'string') {
      textParts.push(p.text)
    }
  }
  return { content: textParts.join('\n').trim(), toolCalls }
}

/**
 * Invoke configured LLM once. Returns `{ ok: true, content, toolCalls }` or
 * `{ ok: false, fallbackReason }` so callers drop cleanly into deterministic mode.
 */
export async function invokeLlm({ messages, tools = [], fetchImpl = globalThis.fetch } = {}) {
  const cfg = getLlmConfig()
  if (!cfg.apiKey) return { ok: false, fallbackReason: 'no-api-key' }
  if (circuit.openUntil > Date.now()) return { ok: false, fallbackReason: 'circuit-open' }

  try {
    const out = cfg.provider === 'gemini'
      ? await callGemini({ cfg, messages, tools, fetchImpl })
      : await callOpenAiCompatible({ cfg, messages, tools, fetchImpl })
    recordSuccess()
    return { ok: true, provider: cfg.provider, model: cfg.model, ...out }
  } catch (err) {
    recordFailure()
    return { ok: false, fallbackReason: err?.message || 'llm-error' }
  }
}

import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  Bot,
  Minus,
  ShieldAlert,
  ShieldCheck
} from 'lucide-react'
import { fetchPrediction } from './predictionApi'
import { Select } from '../ui/Select'
import { Button } from '../ui/Button'

const HORIZONS = [1, 2, 3, 4, 5]

const DIR_OPTIONS = [
  { value: 'ANY', label: 'ANY' },
  { value: 'UP', label: 'UP' },
  { value: 'DOWN', label: 'DOWN' }
]

const ACTION_OPTIONS = [
  { value: 'ALERT', label: 'Alert' },
  { value: 'BUY', label: 'Buy (Guarded)' },
  { value: 'SELL', label: 'Sell (Guarded)' }
]

const HORIZON_OPTIONS = HORIZONS.map((h) => ({
  value: String(h),
  label: `${h}d`
}))

const fmtPrice = (value) =>
  Number.isFinite(Number(value)) ? `$${Number(value).toFixed(2)}` : '--'

const fmtPct = (fraction, digits = 0) => {
  const n = Number(fraction)
  if (!Number.isFinite(n)) return '--'
  const val = Math.abs(n * 100) < 0.5 * 10 ** (-digits) ? 0 : n * 100
  return `${val.toFixed(digits)}%`
}

const fmtSignedPctValue = (pctVal, digits = 2) => {
  const raw = Number(pctVal)
  if (!Number.isFinite(raw)) return '--'
  const threshold = 0.5 * 10 ** (-digits)
  const normalized = Math.abs(raw) < threshold ? 0 : raw
  if (normalized === 0) return `${(0).toFixed(digits)}%`
  return `${normalized > 0 ? '+' : ''}${normalized.toFixed(digits)}%`
}

const normalizeZeroString = (str) =>
  str.replace(/-(0(?:\.0+)?%)/g, '$1').replace(/-(0(?:\.0+)?\/d)/g, '0.00%/d')

const convictionLabel = (tier) => {
  if (tier === 'ACTIONABLE') return 'High Conviction'
  if (tier === 'WEAK') return 'Moderate'
  return 'Low Conviction'
}

const convictionColor = (tier) => {
  if (tier === 'ACTIONABLE') return 'text-[var(--brass)]'
  if (tier === 'WEAK') return 'text-[var(--ivory)]'
  return 'text-[var(--stone)]'
}

/**
 * Convert backend signal factor sentences into clean 2-column metric rows.
 */
function parseFactorRows(factors) {
  if (!Array.isArray(factors)) return []
  const rows = []
  for (const item of factors) {
    if (item && typeof item === 'object' && item.label) {
      rows.push({
        label: String(item.label),
        value: String(item.value ?? '--'),
        tone: item.impact === 'positive' ? 'gain' : item.impact === 'negative' ? 'loss' : 'neutral'
      })
      continue
    }
    const text = String(item || '')
    if (!text) continue
    if (/SMA5/i.test(text)) {
      const m = text.match(/([+-]?\d+(?:\.\d+)?)%\s*gap/i)
      const val = m ? normalizeZeroString(`${m[1]}%`) : (/above/i.test(text) ? 'Bullish' : 'Bearish')
      rows.push({
        label: 'SMA 5 / 20',
        value: val,
        tone: /above|bullish/i.test(text) ? 'gain' : /below|bearish/i.test(text) ? 'loss' : 'neutral'
      })
    } else if (/trend slope/i.test(text)) {
      const m = text.match(/\(([+-]?\d+(?:\.\d+)?)%\s*of price\)/i)
      const val = m ? normalizeZeroString(`${m[1]}%/d`) : '--'
      rows.push({
        label: '20d Trend',
        value: val,
        tone: val.startsWith('+') ? 'gain' : val.startsWith('-') ? 'loss' : 'neutral'
      })
    } else if (/10-day momentum/i.test(text)) {
      const m = text.match(/([+-]?\d+(?:\.\d+)?)%/i)
      const val = m ? fmtSignedPctValue(Number(m[1]), 1) : '--'
      rows.push({
        label: '10d Momentum',
        value: val,
        tone: val.startsWith('+') ? 'gain' : val.startsWith('-') ? 'loss' : 'neutral'
      })
    } else if (/RSI/i.test(text)) {
      const m = text.match(/RSI at\s*(\d+(?:\.\d+)?)/i)
      const val = m ? m[1] : '--'
      rows.push({
        label: 'RSI (14)',
        value: val,
        tone: /oversold/i.test(text) ? 'gain' : /overbought/i.test(text) ? 'loss' : 'neutral'
      })
    } else if (/volatility/i.test(text)) {
      const m = text.match(/([+-]?\d+(?:\.\d+)?)%/i)
      const val = m ? `${Math.abs(Number(m[1])).toFixed(2)}%` : '--'
      rows.push({
        label: 'Daily Volatility',
        value: val,
        tone: /elevated|dampened/i.test(text) ? 'loss' : 'neutral'
      })
    }
  }
  return rows.slice(0, 4)
}

const directionStyle = (dir) => {
  if (dir === 'UP') {
    return {
      pill: 'text-[var(--gain)] bg-[var(--positive-subtle)] border-[var(--gain)]/30',
      Icon: ArrowUpRight
    }
  }
  if (dir === 'DOWN') {
    return {
      pill: 'text-[var(--loss)] bg-[var(--negative-subtle)] border-[var(--loss)]/30',
      Icon: ArrowDownRight
    }
  }
  return {
    pill: 'text-[var(--stone)] bg-[var(--ink-800)] border-[var(--hairline)]',
    Icon: Minus
  }
}

export function ForecastCard({ symbol, horizon: controlledHorizon, onHorizonChange, onPredictionLoaded }) {
  const [internalHorizon, setInternalHorizon] = useState(1)
  const horizon = controlledHorizon ?? internalHorizon
  const setHorizon = (nextH) => {
    setInternalHorizon(nextH)
    onHorizonChange?.(nextH)
  }

  const [state, setState] = useState({ loading: true, prediction: null, message: null, insufficient: false })
  const onLoadedRef = useRef(onPredictionLoaded)

  useEffect(() => {
    onLoadedRef.current = onPredictionLoaded
  }, [onPredictionLoaded])

  useEffect(() => {
    if (!symbol) return
    let cancelled = false
    setState((prev) => ({ ...prev, loading: true, message: null }))
    fetchPrediction(symbol, horizon)
      .then((res) => {
        if (cancelled) return
        if (res?.insufficientData || !res?.prediction) {
          setState({
            loading: false,
            prediction: null,
            insufficient: true,
            message: res?.message || 'Insufficient historical sessions for forecast'
          })
          return
        }
        setState({ loading: false, prediction: res.prediction, insufficient: false, message: null })
        onLoadedRef.current?.(res.prediction)
      })
      .catch((err) => {
        if (cancelled) return
        setState({
          loading: false,
          prediction: null,
          insufficient: false,
          message: err.response?.data?.message || 'Unable to load forecast'
        })
      })
    return () => {
      cancelled = true
    }
  }, [symbol, horizon])

  const p = state.prediction
  const dirStyle = directionStyle(p?.direction)
  const DirIcon = dirStyle.Icon

  const probs = p?.calibratedProbs || null
  const downPct = probs ? Math.max(0, Math.min(100, (probs.DOWN || 0) * 100)) : 0
  const neutralPct = probs ? Math.max(0, Math.min(100, (probs.NEUTRAL || 0) * 100)) : 0
  const upPct = probs ? Math.max(0, Math.min(100, (probs.UP || 0) * 100)) : 0

  const lo = p?.predictedRange?.low
  const hi = p?.predictedRange?.high
  const med = p?.predictedPrice
  const cur = p?.currentPrice
  const span = Number.isFinite(lo) && Number.isFinite(hi) && hi > lo ? hi - lo : null
  const medPos = span && Number.isFinite(med)
    ? Math.max(4, Math.min(96, ((med - lo) / span) * 100))
    : 50
  const curPos = span && Number.isFinite(cur)
    ? Math.max(2, Math.min(98, ((cur - lo) / span) * 100))
    : null

  const factorRows = parseFactorRows(p?.factors)
  const isTrainedOnnx = Boolean(p?.trained && p?.provenance === 'trained-onnx')
  const engineLabel = isTrainedOnnx ? 'Calibrated V3 · ONNX' : 'Technical Model'

  return (
    <section
      aria-label={`ML Forecast for ${symbol}`}
      className="bg-[var(--ink-900)] rounded-2xl border border-[var(--hairline)] p-4 flex flex-col gap-3"
    >
      {/* Header + Horizon Switcher */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Activity className="w-3.5 h-3.5 text-[var(--brass)] shrink-0" aria-hidden="true" />
          <h3 className="text-xs font-semibold text-[var(--ivory)] truncate">
            {symbol} Outlook
          </h3>
        </div>
        <div
          role="group"
          aria-label="Forecast horizon"
          className="flex items-center gap-0.5 rounded-lg bg-[var(--ink-800)] p-0.5 border border-[var(--hairline)] shrink-0"
        >
          {HORIZONS.map((h) => (
            <button
              key={h}
              type="button"
              onClick={() => setHorizon(h)}
              aria-pressed={horizon === h}
              className={`px-1.5 py-0.5 rounded-md text-[11px] mf-num transition cursor-pointer ${
                horizon === h
                  ? 'bg-[var(--ivory)] text-[var(--ink-950)] font-semibold'
                  : 'text-[var(--stone)] hover:text-[var(--ivory)]'
              }`}
            >
              {h}d
            </button>
          ))}
        </div>
      </div>

      {state.loading && (
        <div className="space-y-2 animate-pulse py-1" aria-busy="true">
          <div className="h-6 w-2/3 rounded-md bg-[var(--ink-800)]" />
          <div className="h-2.5 w-full rounded bg-[var(--ink-800)]" />
          <div className="h-8 w-full rounded-md bg-[var(--ink-800)]" />
        </div>
      )}

      {!state.loading && !p && (
        <div className="py-2 text-xs text-[var(--stone)]">
          {state.message || 'Forecast temporarily unavailable.'}
        </div>
      )}

      {!state.loading && p && (
        <>
          {/* Direction + Inline Conviction + Confidence */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs mf-num font-semibold ${dirStyle.pill}`}
              >
                <DirIcon className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{p.direction}</span>
              </span>
              {p.signalStrength?.tier && (
                <span className={`text-xs font-medium truncate ${convictionColor(p.signalStrength.tier)}`}>
                  {convictionLabel(p.signalStrength.tier)}
                </span>
              )}
            </div>

            <div className="text-right shrink-0">
              <div className="text-lg font-semibold mf-num text-[var(--ivory)] leading-none">
                {fmtPct(p.confidence, 1)}
              </div>
              <div className="text-[11px] text-[var(--stone)] mt-0.5">Confidence</div>
            </div>
          </div>

          {/* Segmented Class Probability Bar */}
          {probs && (
            <div className="space-y-1">
              <div
                className="flex h-1.5 w-full overflow-hidden rounded-full bg-[var(--ink-800)]"
                aria-label="Class probabilities"
              >
                <div
                  style={{ width: `${downPct}%` }}
                  className="bg-[var(--loss)] transition-[width] duration-300"
                  title={`Down ${downPct.toFixed(1)}%`}
                />
                <div
                  style={{ width: `${neutralPct}%` }}
                  className="bg-[var(--stone-muted)]/50 transition-[width] duration-300"
                  title={`Flat ${neutralPct.toFixed(1)}%`}
                />
                <div
                  style={{ width: `${upPct}%` }}
                  className="bg-[var(--gain)] transition-[width] duration-300"
                  title={`Up ${upPct.toFixed(1)}%`}
                />
              </div>
              <div className="flex items-center justify-between text-[11px] mf-num text-[var(--stone)]">
                <span className="text-[var(--loss)]">Down {Math.round(downPct)}%</span>
                <span>Flat {Math.round(neutralPct)}%</span>
                <span className="text-[var(--gain)]">Up {Math.round(upPct)}%</span>
              </div>
            </div>
          )}

          {/* Hairline-Separated 80% Range Track */}
          {Number.isFinite(lo) && Number.isFinite(hi) && (
            <div className="pt-2.5 border-t border-[var(--hairline)] space-y-2">
              <div className="flex items-center justify-between text-[11px] text-[var(--stone)]">
                <span>
                  Expected Range <span className="text-[var(--stone-muted)]">(80% Band)</span>
                </span>
                {Number.isFinite(p.expectedChangePct) && (
                  <span
                    className={`mf-num font-semibold ${
                      p.expectedChangePct >= 0 ? 'text-[var(--gain)]' : 'text-[var(--loss)]'
                    }`}
                  >
                    {fmtSignedPctValue(p.expectedChangePct, 2)}
                  </span>
                )}
              </div>

              <div className="relative h-1.5 rounded-full bg-[var(--ink-800)]">
                <div
                  className="absolute inset-y-0 left-0 right-0 rounded-full opacity-35"
                  style={{
                    background: 'linear-gradient(90deg, var(--loss), var(--brass), var(--gain))'
                  }}
                />
                {curPos !== null && (
                  <span
                    title={`Current ${fmtPrice(cur)}`}
                    style={{ left: `${curPos}%` }}
                    className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-1.5 h-3 rounded-full bg-[var(--stone)]"
                  />
                )}
                <span
                  title={`Expected ${fmtPrice(med)}`}
                  style={{ left: `${medPos}%` }}
                  className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full bg-[var(--ivory)] border border-[var(--ink-950)]"
                />
              </div>

              <div className="grid grid-cols-3 gap-2 text-xs mf-num">
                <div>
                  <span className="font-sans text-[11px] text-[var(--stone)] block">Lower Bound</span>
                  <span className="text-[var(--ivory)]">{fmtPrice(lo)}</span>
                </div>
                <div className="text-center">
                  <span className="font-sans text-[11px] text-[var(--brass)] block">Expected</span>
                  <span className="text-[var(--ivory)] font-semibold">{fmtPrice(med)}</span>
                </div>
                <div className="text-right">
                  <span className="font-sans text-[11px] text-[var(--stone)] block">Upper Bound</span>
                  <span className="text-[var(--ivory)]">{fmtPrice(hi)}</span>
                </div>
              </div>
            </div>
          )}

          {/* Key Metric Rows */}
          {factorRows.length > 0 && (
            <div className="pt-1.5 border-t border-[var(--hairline)] divide-y divide-[var(--hairline)]">
              {factorRows.map((row) => (
                <div key={row.label} className="flex items-center justify-between py-1.5 text-xs">
                  <span className="text-[var(--stone)]">{row.label}</span>
                  <span
                    className={`mf-num font-medium ${
                      row.tone === 'gain'
                        ? 'text-[var(--gain)]'
                        : row.tone === 'loss'
                          ? 'text-[var(--loss)]'
                          : 'text-[var(--ivory)]'
                    }`}
                  >
                    {row.value}
                  </span>
                </div>
              ))}
            </div>
          )}

          {/* Footer */}
          <div className="pt-2 border-t border-[var(--hairline)] flex items-center justify-between gap-2 text-xs text-[var(--stone)]">
            <div className="flex items-center gap-1.5 min-w-0">
              {isTrainedOnnx ? (
                <ShieldCheck className="w-3.5 h-3.5 text-[var(--gain)] shrink-0" aria-hidden="true" />
              ) : (
                <ShieldAlert className="w-3.5 h-3.5 text-[var(--brass)] shrink-0" aria-hidden="true" />
              )}
              <span className="truncate">{engineLabel}</span>
            </div>
            <Link to="/accuracy" className="text-[var(--brass)] hover:underline shrink-0 font-medium">
              Accuracy →
            </Link>
          </div>
        </>
      )}
    </section>
  )
}

export function AutomationPanel({
  symbol,
  automationRule,
  alphaVerified = false,
  defaultHorizon = 1,
  onSaveAutomation,
  onToggleAutomation
}) {
  const [direction, setDirection] = useState(automationRule?.direction || 'ANY')
  const [action, setAction] = useState(automationRule?.action || 'ALERT')
  const [threshold, setThreshold] = useState(
    Math.round((automationRule?.confidenceThreshold || 0.65) * 100)
  )
  const [quantity, setQuantity] = useState(automationRule?.quantity || 1)
  const [budget, setBudget] = useState(
    automationRule?.budgetPerTrade > 0 ? String(automationRule.budgetPerTrade) : ''
  )
  const [horizonDays, setHorizonDays] = useState(
    String(automationRule?.horizonDays || defaultHorizon || 1)
  )
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    setDirection(automationRule?.direction || 'ANY')
    setAction(automationRule?.action || 'ALERT')
    setThreshold(Math.round((automationRule?.confidenceThreshold || 0.65) * 100))
    setQuantity(automationRule?.quantity || 1)
    setBudget(automationRule?.budgetPerTrade > 0 ? String(automationRule.budgetPerTrade) : '')
    setHorizonDays(String(automationRule?.horizonDays || defaultHorizon || 1))
  }, [automationRule, defaultHorizon])

  const submit = async (e) => {
    e.preventDefault()
    setSaving(true)
    try {
      const parsedBudget = Number(budget)
      await onSaveAutomation?.({
        symbol,
        direction,
        action,
        horizonDays: Number(horizonDays),
        confidenceThreshold: Number(threshold) / 100,
        quantity: Math.max(1, Number.parseInt(quantity, 10) || 1),
        budgetPerTrade: Number.isFinite(parsedBudget) && parsedBudget > 0 ? parsedBudget : 0,
        enabled: true
      })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="bg-[var(--ink-900)] rounded-2xl border border-[var(--hairline)] p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-[var(--ivory)] flex items-center gap-1.5">
          <Bot className="w-3.5 h-3.5 text-[var(--brass)]" aria-hidden="true" />
          <span>Automation Rule</span>
        </span>
        {automationRule && (
          <button
            type="button"
            onClick={() => onToggleAutomation?.(symbol, !automationRule.enabled)}
            className={`text-[11px] mf-num px-2 py-0.5 rounded-md border transition cursor-pointer ${
              automationRule.enabled
                ? 'bg-[var(--positive-subtle)] text-[var(--gain)] border-[var(--gain)]/30'
                : 'bg-[var(--ink-800)] text-[var(--stone)] border-[var(--hairline)]'
            }`}
          >
            {automationRule.enabled ? 'Active' : 'Paused'}
          </button>
        )}
      </div>

      <form onSubmit={submit} className="space-y-2.5">
        <div className="grid grid-cols-3 gap-2">
          <div>
            <label className="text-[11px] text-[var(--stone)] block mb-1">Trigger</label>
            <Select
              ariaLabel="Automation direction"
              value={direction}
              onChange={setDirection}
              options={DIR_OPTIONS}
            />
          </div>

          <div>
            <label className="text-[11px] text-[var(--stone)] block mb-1">Action</label>
            <Select
              ariaLabel="Automation action"
              value={action}
              onChange={setAction}
              options={ACTION_OPTIONS}
            />
          </div>

          <div>
            <label className="text-[11px] text-[var(--stone)] block mb-1">Horizon</label>
            <Select
              ariaLabel="Automation horizon"
              value={horizonDays}
              onChange={setHorizonDays}
              options={HORIZON_OPTIONS}
            />
          </div>
        </div>

        {/* Tight 3-Parameter Inputs: Confidence %, Quantity shares, Max Order $ */}
        <div className="grid grid-cols-3 gap-2">
          <div>
            <label htmlFor={`rule-conf-${symbol}`} className="text-[11px] text-[var(--stone)] block mb-1">
              Confidence
            </label>
            <div className="flex items-center h-[34px] px-2 bg-[var(--ink-800)] border border-[var(--hairline)] focus-within:border-[var(--brass)] rounded-lg">
              <input
                id={`rule-conf-${symbol}`}
                type="number"
                min="30"
                max="95"
                value={threshold}
                onChange={(e) => setThreshold(e.target.value)}
                className="w-full min-w-0 bg-transparent text-xs mf-num text-[var(--ivory)] focus:outline-none"
              />
              <span className="text-[11px] mf-num text-[var(--stone-muted)] ml-1 shrink-0">%</span>
            </div>
          </div>

          <div>
            <label htmlFor={`rule-qty-${symbol}`} className="text-[11px] text-[var(--stone)] block mb-1">
              Quantity
            </label>
            <div className="flex items-center h-[34px] px-2 bg-[var(--ink-800)] border border-[var(--hairline)] focus-within:border-[var(--brass)] rounded-lg">
              <input
                id={`rule-qty-${symbol}`}
                type="number"
                min="1"
                max="10000"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                className="w-full min-w-0 bg-transparent text-xs mf-num text-[var(--ivory)] focus:outline-none"
              />
              <span className="text-[11px] text-[var(--stone-muted)] ml-1 shrink-0">shares</span>
            </div>
          </div>

          <div>
            <label htmlFor={`rule-budget-${symbol}`} className="text-[11px] text-[var(--stone)] block mb-1">
              Max Order
            </label>
            <div className="flex items-center h-[34px] px-2 bg-[var(--ink-800)] border border-[var(--hairline)] focus-within:border-[var(--brass)] rounded-lg">
              <span className="text-[11px] mf-num text-[var(--stone-muted)] mr-1 shrink-0">$</span>
              <input
                id={`rule-budget-${symbol}`}
                type="number"
                min="0"
                step="1"
                placeholder="Auto"
                value={budget}
                onChange={(e) => setBudget(e.target.value)}
                className="w-full min-w-0 bg-transparent text-xs mf-num text-[var(--ivory)] placeholder:text-[var(--stone-muted)] focus:outline-none"
              />
            </div>
          </div>
        </div>

        {action !== 'ALERT' && !alphaVerified && (
          <div className="rounded-lg border border-[var(--brass)]/30 bg-[var(--accent-subtle)] px-2.5 py-1.5 text-[11px] text-[var(--brass)] flex items-start gap-2">
            <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Auto-trading is guarded in paper mode. Use <strong>Alert</strong> for live notifications.
            </span>
          </div>
        )}

        <Button type="submit" disabled={saving} variant="secondary" size="sm" className="w-full">
          {saving ? 'Saving...' : automationRule ? 'Update Rule' : 'Save Rule'}
        </Button>
      </form>
    </div>
  )
}

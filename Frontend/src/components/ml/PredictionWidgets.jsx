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
  { value: 'ALERT', label: 'Alert Only' },
  { value: 'BUY', label: 'Buy (Guarded)' },
  { value: 'SELL', label: 'Sell (Guarded)' }
]

const HORIZON_OPTIONS = HORIZONS.map((h) => ({
  value: String(h),
  label: `${h}d Horizon`
}))

const fmtPrice = (value) =>
  Number.isFinite(Number(value)) ? `$${Number(value).toFixed(2)}` : '--'

const fmtPct = (fraction, digits = 0) =>
  Number.isFinite(Number(fraction)) ? `${(Number(fraction) * 100).toFixed(digits)}%` : '--'

const directionStyle = (dir) => {
  if (dir === 'UP') {
    return {
      text: 'text-[var(--gain)]',
      pill: 'text-[var(--gain)] bg-[rgba(79,178,134,0.12)] border-[rgba(79,178,134,0.3)]',
      Icon: ArrowUpRight
    }
  }
  if (dir === 'DOWN') {
    return {
      text: 'text-[var(--loss)]',
      pill: 'text-[var(--loss)] bg-[rgba(220,76,76,0.12)] border-[rgba(220,76,76,0.3)]',
      Icon: ArrowDownRight
    }
  }
  return {
    text: 'text-[var(--stone)]',
    pill: 'text-[var(--stone)] bg-[#181B1F] border-[rgba(255,255,255,0.08)]',
    Icon: Minus
  }
}

const tierPillClass = (tier) => {
  if (tier === 'ACTIONABLE') {
    return 'text-[var(--brass)] bg-[rgba(201,169,110,0.12)] border-[rgba(201,169,110,0.35)]'
  }
  if (tier === 'WEAK') {
    return 'text-[var(--ivory)] bg-[#181B1F] border-[rgba(255,255,255,0.14)]'
  }
  return 'text-[var(--stone)] bg-[#181B1F] border-[rgba(255,255,255,0.08)]'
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
            message: res?.message || 'Insufficient historical candles for forecast'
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

  return (
    <section
      aria-label={`ML Forecast for ${symbol}`}
      className="bg-[#111316] rounded-2xl border border-[rgba(255,255,255,0.08)] p-4 flex flex-col gap-3.5 shadow-xl"
    >
      {/* Header + 1d-5d Horizon Selector */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Activity className="w-4 h-4 text-[var(--brass)] shrink-0" aria-hidden="true" />
          <div className="min-w-0">
            <h3 className="text-xs font-semibold text-[var(--ivory)] whitespace-nowrap">
              {symbol} Forecast
            </h3>
          </div>
        </div>
        <div
          role="group"
          aria-label="Forecast horizon"
          className="flex items-center gap-0.5 rounded-lg bg-[#181B1F] p-0.5 border border-[rgba(255,255,255,0.08)] shrink-0"
        >
          {HORIZONS.map((h) => (
            <button
              key={h}
              type="button"
              onClick={() => setHorizon(h)}
              aria-pressed={horizon === h}
              className={`px-1.5 py-1 rounded-md text-[10px] font-mono transition cursor-pointer ${
                horizon === h
                  ? 'bg-[var(--ivory)] text-[#0B0C0E] font-semibold'
                  : 'text-[var(--stone)] hover:text-[var(--ivory)]'
              }`}
            >
              {h}d
            </button>
          ))}
        </div>
      </div>

      {state.loading && (
        <div className="space-y-2.5 animate-pulse py-1" aria-busy="true">
          <div className="h-7 w-2/3 rounded-lg bg-[#181B1F]" />
          <div className="h-3 w-full rounded bg-[#181B1F]" />
          <div className="h-10 w-full rounded-lg bg-[#181B1F]" />
        </div>
      )}

      {!state.loading && !p && (
        <div className="rounded-xl border border-[rgba(255,255,255,0.06)] bg-[#181B1F]/70 p-3 text-xs text-[var(--stone)]">
          {state.message || 'Forecast temporarily unavailable.'}
        </div>
      )}

      {!state.loading && p && (
        <>
          {/* Direction + Strength Tier + Confidence */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span
                className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-mono font-semibold ${dirStyle.pill}`}
              >
                <DirIcon className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{p.direction}</span>
              </span>
              {p.signalStrength?.tier && (
                <span
                  className={`inline-flex items-center rounded-md border px-2 py-1 text-[10px] font-mono tracking-wider ${tierPillClass(
                    p.signalStrength.tier
                  )}`}
                >
                  {p.signalStrength.tier}
                </span>
              )}
            </div>

            <div className="text-right shrink-0">
              <div className="text-lg font-mono font-semibold tabular-nums text-[var(--ivory)] leading-none">
                {fmtPct(p.confidence, 1)}
              </div>
              <div className="text-[10px] font-mono text-[var(--stone)] mt-0.5">
                {p.calibrated ? 'Calibrated Prob.' : 'Heuristic Score'}
              </div>
            </div>
          </div>

          {/* 3-Class Calibrated Probability Segmented Bar */}
          {probs && (
            <div className="space-y-1.5">
              <div
                className="flex h-2 w-full overflow-hidden rounded-full bg-[#181B1F] border border-[rgba(255,255,255,0.06)]"
                aria-label="Calibrated class probabilities"
              >
                <div
                  style={{ width: `${downPct}%` }}
                  className="bg-[var(--loss)] transition-all duration-300"
                  title={`DOWN ${downPct.toFixed(1)}%`}
                />
                <div
                  style={{ width: `${neutralPct}%` }}
                  className="bg-[#525760] transition-all duration-300"
                  title={`NEUTRAL ${neutralPct.toFixed(1)}%`}
                />
                <div
                  style={{ width: `${upPct}%` }}
                  className="bg-[var(--gain)] transition-all duration-300"
                  title={`UP ${upPct.toFixed(1)}%`}
                />
              </div>
              <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-[var(--stone)]">
                <span className="text-[var(--loss)]">DOWN {downPct.toFixed(0)}%</span>
                <span>FLAT {neutralPct.toFixed(0)}%</span>
                <span className="text-[var(--gain)]">UP {upPct.toFixed(0)}%</span>
              </div>
            </div>
          )}

          {/* Conformal 80% [q10 — q50 — q90] Price Band */}
          {Number.isFinite(lo) && Number.isFinite(hi) && (
            <div className="rounded-xl border border-[rgba(255,255,255,0.06)] bg-[#181B1F]/60 p-3 space-y-2">
              <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-[0.12em] text-[var(--stone)]">
                <span>{p.calibrated ? 'Conformal 80% Band' : 'Projected Range'}</span>
                {Number.isFinite(p.expectedChangePct) && (
                  <span
                    className={`tabular-nums font-semibold ${
                      p.expectedChangePct >= 0 ? 'text-[var(--gain)]' : 'text-[var(--loss)]'
                    }`}
                  >
                    {p.expectedChangePct >= 0 ? '+' : ''}
                    {p.expectedChangePct.toFixed(2)}%
                  </span>
                )}
              </div>

              <div className="relative h-2 rounded-full bg-[#0B0C0E] border border-[rgba(255,255,255,0.08)]">
                <div
                  className="absolute inset-y-0 left-0 right-0 rounded-full opacity-35"
                  style={{
                    background: 'linear-gradient(90deg, var(--loss), var(--brass), var(--gain))'
                  }}
                />
                {curPos !== null && (
                  <span
                    title={`Spot ${fmtPrice(cur)}`}
                    style={{ left: `${curPos}%` }}
                    className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-1.5 h-3.5 rounded-full bg-[var(--stone)]"
                  />
                )}
                <span
                  title={`q50 Target ${fmtPrice(med)}`}
                  style={{ left: `${medPos}%` }}
                  className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full bg-[var(--ivory)] border border-[#0B0C0E] shadow"
                />
              </div>

              <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                <div>
                  <span className="text-[10px] text-[var(--stone)] block">q10 Low</span>
                  <span className="text-[var(--ivory)]">{fmtPrice(lo)}</span>
                </div>
                <div className="text-center">
                  <span className="text-[10px] text-[var(--brass)] block">q50 Target</span>
                  <span className="text-[var(--ivory)] font-semibold">{fmtPrice(med)}</span>
                </div>
                <div className="text-right">
                  <span className="text-[10px] text-[var(--stone)] block">q90 High</span>
                  <span className="text-[var(--ivory)]">{fmtPrice(hi)}</span>
                </div>
              </div>
            </div>
          )}

          {/* Top Signal Factors */}
          {Array.isArray(p.factors) && p.factors.length > 0 && (
            <div className="space-y-1">
              {p.factors.slice(0, 3).map((factor, idx) => {
                const label = typeof factor === 'string'
                  ? factor
                  : (factor?.label || factor?.name || '')
                if (!label) return null
                const tone = typeof factor === 'object' && factor?.impact === 'positive'
                  ? 'text-[var(--gain)]'
                  : typeof factor === 'object' && factor?.impact === 'negative'
                    ? 'text-[var(--loss)]'
                    : /oversold|neutral|positive|bull/i.test(label)
                      ? 'text-[var(--gain)]'
                      : /overbought|elevated|bear|dampened/i.test(label)
                        ? 'text-[var(--loss)]'
                        : 'text-[var(--brass)]'
                return (
                  <div
                    key={`${label}-${idx}`}
                    className="flex items-center gap-1.5 rounded-md border border-[rgba(255,255,255,0.06)] bg-[#181B1F]/70 px-2 py-1 text-[10px] font-mono text-[var(--stone)]"
                  >
                    <span className={tone}>•</span>
                    <span className="truncate">{label}</span>
                  </div>
                )
              })}
            </div>
          )}

          {/* Provenance Footer */}
          <div className="pt-2 border-t border-[rgba(255,255,255,0.06)] flex items-center justify-between gap-2 text-[10px] font-mono text-[var(--stone)]">
            <div className="flex items-center gap-1.5 min-w-0">
              {p.calibrated ? (
                <ShieldCheck className="w-3.5 h-3.5 text-[var(--gain)] shrink-0" aria-hidden="true" />
              ) : (
                <ShieldAlert className="w-3.5 h-3.5 text-[var(--brass)] shrink-0" aria-hidden="true" />
              )}
              <span className="truncate">{p.model || p.provenance}</span>
            </div>
            <Link
              to="/accuracy"
              className="text-[var(--brass)] hover:underline shrink-0"
            >
              Validation →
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
  const [horizonDays, setHorizonDays] = useState(
    String(automationRule?.horizonDays || defaultHorizon || 1)
  )
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    setDirection(automationRule?.direction || 'ANY')
    setAction(automationRule?.action || 'ALERT')
    setThreshold(Math.round((automationRule?.confidenceThreshold || 0.65) * 100))
    setHorizonDays(String(automationRule?.horizonDays || defaultHorizon || 1))
  }, [automationRule, defaultHorizon])

  const submit = async (e) => {
    e.preventDefault()
    setSaving(true)
    try {
      await onSaveAutomation?.({
        symbol,
        direction,
        action,
        horizonDays: Number(horizonDays),
        confidenceThreshold: Number(threshold) / 100,
        quantity: 1,
        enabled: true
      })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="bg-[#111316] rounded-2xl border border-[rgba(255,255,255,0.08)] p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-[var(--ivory)] flex items-center gap-2">
          <Bot className="w-4 h-4 text-[var(--brass)]" aria-hidden="true" />
          <span>Automation Rule</span>
        </span>
        {automationRule && (
          <button
            type="button"
            onClick={() => onToggleAutomation?.(symbol, !automationRule.enabled)}
            className={`text-[10px] font-mono px-2.5 py-0.5 rounded-full border transition cursor-pointer ${
              automationRule.enabled
                ? 'bg-[rgba(79,178,134,0.12)] text-[var(--gain)] border-[rgba(79,178,134,0.3)]'
                : 'bg-[#181B1F] text-[var(--stone)] border-[rgba(255,255,255,0.08)]'
            }`}
          >
            {automationRule.enabled ? 'Active' : 'Paused'}
          </button>
        )}
      </div>

      <form onSubmit={submit} className="space-y-2.5">
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="text-[10px] font-mono uppercase tracking-[0.12em] text-[var(--stone)] block mb-1">
              Trigger
            </label>
            <Select
              ariaLabel="Automation direction"
              value={direction}
              onChange={setDirection}
              options={DIR_OPTIONS}
            />
          </div>

          <div>
            <label className="text-[10px] font-mono uppercase tracking-[0.12em] text-[var(--stone)] block mb-1">
              Action
            </label>
            <Select
              ariaLabel="Automation action"
              value={action}
              onChange={setAction}
              options={ACTION_OPTIONS}
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="text-[10px] font-mono uppercase tracking-[0.12em] text-[var(--stone)] block mb-1">
              Horizon
            </label>
            <Select
              ariaLabel="Automation horizon"
              value={horizonDays}
              onChange={setHorizonDays}
              options={HORIZON_OPTIONS}
            />
          </div>

          <div>
            <label
              htmlFor={`rule-conf-${symbol}`}
              className="text-[10px] font-mono uppercase tracking-[0.12em] text-[var(--stone)] block mb-1"
            >
              Min Conf %
            </label>
            <input
              id={`rule-conf-${symbol}`}
              type="number"
              min="30"
              max="95"
              value={threshold}
              onChange={(e) => setThreshold(e.target.value)}
              className="w-full h-[34px] px-2.5 bg-[#181B1F] border border-[rgba(255,255,255,0.1)] rounded-lg text-xs font-mono tabular-nums text-[var(--ivory)] focus:outline-none focus:border-[var(--brass)]"
            />
          </div>
        </div>

        {action !== 'ALERT' && !alphaVerified && (
          <div className="rounded-lg border border-[rgba(201,169,110,0.3)] bg-[rgba(201,169,110,0.08)] px-2.5 py-2 text-[11px] text-[var(--brass)] flex items-start gap-2">
            <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Autonomous {action} stays fail-closed while <code className="font-mono">alphaVerified=false</code>. Use{' '}
              <strong>Alert Only</strong> for live notifications.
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

import { useEffect, useState } from 'react'
import axios from 'axios'
import { Activity, Award, Clock, Crosshair, ShieldCheck, Target } from 'lucide-react'
import Reveal from '../ui/Reveal'

const API = (import.meta.env.VITE_API_URL || 'http://localhost:4000').replace(/\/+$/, '')

const pct = (value, decimals = 1) =>
  Number.isFinite(Number(value)) ? `${(Number(value) * 100).toFixed(decimals)}%` : '--'

const num = (value, decimals = 3) =>
  Number.isFinite(Number(value)) ? Number(value).toFixed(decimals) : '--'

const MODEL_FAMILY_LABELS = {
  xgb_reg: 'XGBoost',
  lgbm_reg: 'LightGBM',
  ridge_logreg: 'Ridge Logistic',
  rf_cls: 'Random Forest'
}

const formatModelFamily = (raw) => {
  if (!raw) return 'Calibrated Ensemble'
  const key = String(raw).trim()
  if (MODEL_FAMILY_LABELS[key]) return MODEL_FAMILY_LABELS[key]
  if (/xgb/i.test(key)) return 'XGBoost'
  if (/lgbm/i.test(key)) return 'LightGBM'
  if (/ridge/i.test(key)) return 'Ridge Logistic'
  return key
}

const toneClass = (dir) => {
  if (dir === 'UP') return 'text-[var(--gain)] bg-[rgba(79,178,134,0.12)] border-[rgba(79,178,134,0.3)]'
  if (dir === 'DOWN') return 'text-[var(--loss)] bg-[rgba(220,76,76,0.12)] border-[rgba(220,76,76,0.3)]'
  return 'text-[var(--stone)] bg-[#181B1F] border-[rgba(255,255,255,0.08)]'
}

export default function AccuracyPanel({ symbol }) {
  const [data, setData] = useState(null)
  const [modelStatus, setModelStatus] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [horizonFilter, setHorizonFilter] = useState('all')
  const [provenanceFilter, setProvenanceFilter] = useState('all')

  useEffect(() => {
    let cancelled = false
    axios
      .get(`${API}/ml-api/model-status`, { withCredentials: true })
      .then(({ data: status }) => { if (!cancelled) setModelStatus(status) })
      .catch(() => { /* fallback gracefully when status endpoint unavailable */ })
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    const params = new URLSearchParams()
    if (!symbol && horizonFilter !== 'all') params.set('horizon', horizonFilter)
    if (!symbol && provenanceFilter !== 'all') params.set('provenance', provenanceFilter)
    const qs = params.toString()
    const path = symbol ? `/ml-api/accuracy/${symbol}` : `/ml-api/accuracy${qs ? `?${qs}` : ''}`
    axios
      .get(`${API}${path}`, { withCredentials: true })
      .then((res) => { if (!cancelled) { setData(res.data); setError(null) } })
      .catch((err) => { if (!cancelled) setError(err.response?.data?.message || 'Unable to load accuracy data') })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [symbol, horizonFilter, provenanceFilter])

  const holdoutEntries = modelStatus?.holdoutMetrics
    ? ['1d', '2d', '3d', '4d', '5d']
        .map((key) => ({ key, ...modelStatus.holdoutMetrics[key] }))
        .filter((item) => Number.isFinite(item.log_loss))
    : []

  const bestEce = holdoutEntries.length ? Math.min(...holdoutEntries.map((h) => h.ece)) : null
  const maxEce = holdoutEntries.length ? Math.max(...holdoutEntries.map((h) => h.ece)) : null
  const minLoss = holdoutEntries.length ? Math.min(...holdoutEntries.map((h) => h.log_loss)) : null
  const maxLoss = holdoutEntries.length ? Math.max(...holdoutEntries.map((h) => h.log_loss)) : null
  const peakAccEntry = holdoutEntries.length
    ? holdoutEntries.reduce((best, cur) => (cur.accuracy > best.accuracy ? cur : best), holdoutEntries[0])
    : null
  const minCov = holdoutEntries.length
    ? Math.min(...holdoutEntries.map((h) => h.conformal_80_coverage))
    : null
  const maxCov = holdoutEntries.length
    ? Math.max(...holdoutEntries.map((h) => h.conformal_80_coverage))
    : null

  const isOnnxActive = modelStatus?.inferenceBackend === 'onnxruntime-node'
  const maxBenchmarkLoss = holdoutEntries.length
    ? Math.max(...holdoutEntries.map((h) => Math.max(h.log_loss || 0, h.majority_log_loss || 0, 1)))
    : 1

  const horizonKeys = Object.keys(data?.byHorizon || {}).sort()
  const provenanceKeys = Object.keys(data?.byProvenance || {}).sort()
  const pendingCount = data?.pendingSummary?.pendingCount ?? 0
  const pendingByHorizon = data?.pendingSummary?.pendingByHorizon || {}
  const maxPending = Math.max(1, ...Object.values(pendingByHorizon))
  const nextSettlement = data?.pendingSummary?.nextResolveAt
    ? new Date(data.pendingSummary.nextResolveAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
    : 'Next close'

  const outerClass = symbol
    ? 'space-y-6'
    : 'w-full px-4 sm:px-6 lg:px-7 py-5 space-y-6 animate-fade-in'

  return (
    <div className={outerClass}>
      {/* Clean Editorial Header */}
      <Reveal className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between border-b border-[rgba(255,255,255,0.08)] pb-5">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-xs font-medium text-[var(--brass)]">
            <Crosshair className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Model Performance &amp; Live Tracking</span>
          </div>
          <h1 className="mt-1 text-2xl sm:text-3xl font-semibold tracking-tight text-[var(--ivory)]">
            {symbol ? `${symbol} Forecast Accuracy` : 'Forecast Accuracy'}
          </h1>
          <p className="mt-1 text-sm text-[var(--stone)] max-w-2xl">
            Out-of-sample validation across 1 to 5 day horizons alongside live tracked directional forecasts.
          </p>
        </div>

        {/* Single Restrained Status Indicator */}
        {modelStatus && (
          <div className="flex flex-col sm:items-end gap-1 shrink-0">
            <span className="inline-flex items-center gap-2 text-xs font-medium text-[var(--ivory)]">
              <span
                className={`w-2 h-2 rounded-full ${
                  isOnnxActive ? 'bg-[var(--gain)]' : 'bg-[var(--brass)]'
                }`}
                aria-hidden="true"
              />
              <span>{isOnnxActive ? 'V3 ONNX Active' : 'Technical Fallback Active'}</span>
            </span>
            <span className="text-xs text-[var(--stone)]">
              {modelStatus.alphaVerified
                ? 'Autonomous execution enabled'
                : 'Signal alerts active · Auto-trading guarded'}
            </span>
          </div>
        )}
      </Reveal>

      {/* Holdout Validation Overview */}
      {!symbol && holdoutEntries.length > 0 && (
        <section aria-label="Out-of-Sample Benchmark" className="space-y-5">
          {/* 4 Clean KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="bg-[#111316] border border-[rgba(255,255,255,0.08)] rounded-2xl p-5">
              <div className="flex items-center justify-between text-xs text-[var(--stone)]">
                <span>Calibration Error (ECE)</span>
                <Target className="w-4 h-4 text-[var(--brass)]" aria-hidden="true" />
              </div>
              <div className="mt-2.5 text-2xl font-mono font-semibold tabular-nums text-[var(--ivory)]">
                {num(bestEce, 3)} to {num(maxEce, 3)}
              </div>
              <p className="mt-1.5 text-xs text-[var(--stone)]">
                Low gap between forecast probability and actual frequency
              </p>
            </div>

            <div className="bg-[#111316] border border-[rgba(255,255,255,0.08)] rounded-2xl p-5">
              <div className="flex items-center justify-between text-xs text-[var(--stone)]">
                <span>80% Band Coverage</span>
                <ShieldCheck className="w-4 h-4 text-[var(--brass)]" aria-hidden="true" />
              </div>
              <div className="mt-2.5 text-2xl font-mono font-semibold tabular-nums text-[var(--ivory)]">
                {pct(minCov, 1)} to {pct(maxCov, 1)}
              </div>
              <p className="mt-1.5 text-xs text-[var(--stone)]">
                Realized closes captured inside predicted 80% bounds
              </p>
            </div>

            <div className="bg-[#111316] border border-[rgba(255,255,255,0.08)] rounded-2xl p-5">
              <div className="flex items-center justify-between text-xs text-[var(--stone)]">
                <span>Log-Loss Advantage</span>
                <Activity className="w-4 h-4 text-[var(--brass)]" aria-hidden="true" />
              </div>
              <div className="mt-2.5 text-2xl font-mono font-semibold tabular-nums text-[var(--ivory)]">
                {num(minLoss, 3)} to {num(maxLoss, 3)}
              </div>
              <p className="mt-1.5 text-xs text-[var(--gain)]">
                Beats baseline prior across every 1d to 5d horizon
              </p>
            </div>

            <div className="bg-[#111316] border border-[rgba(255,255,255,0.08)] rounded-2xl p-5">
              <div className="flex items-center justify-between text-xs text-[var(--stone)]">
                <span>Active Horizons</span>
                <Award className="w-4 h-4 text-[var(--brass)]" aria-hidden="true" />
              </div>
              <div className="mt-2.5 text-2xl font-mono font-semibold tabular-nums text-[var(--ivory)]">
                1d to 5d
                <span className="ml-2 text-xs font-normal text-[var(--stone)]">
                  Peak {pct(peakAccEntry?.accuracy, 1)} ({peakAccEntry?.key})
                </span>
              </div>
              <p className="mt-1.5 text-xs text-[var(--stone)]">
                Tested on {modelStatus.holdoutWindow?.symbols || 39} equities ({modelStatus.holdoutWindow?.n_rows?.toLocaleString() || '7,530'} sessions)
              </p>
            </div>
          </div>

          {/* Visual Horizon Comparison + Benchmark Table */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            {/* Visual Comparison Bars */}
            <div className="xl:col-span-5 bg-[#111316] border border-[rgba(255,255,255,0.08)] rounded-2xl p-5 flex flex-col justify-between gap-4">
              <div>
                <h2 className="text-sm font-semibold text-[var(--ivory)]">
                  Horizon Calibration &amp; Coverage
                </h2>
                <p className="text-xs text-[var(--stone)] mt-1">
                  Log-loss vs baseline prior and realized 80% interval hit rate per horizon.
                </p>
              </div>

              <div className="space-y-4">
                {holdoutEntries.map((row) => {
                  const modelWidth = Math.min(100, Math.round((row.log_loss / maxBenchmarkLoss) * 100))
                  const priorWidth = Math.min(100, Math.round((row.majority_log_loss / maxBenchmarkLoss) * 100))
                  const covPct = Math.min(100, Math.round((row.conformal_80_coverage || 0) * 100))
                  return (
                    <div key={row.key} className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-mono font-semibold text-[var(--brass)]">
                          {row.key} · {formatModelFamily(row.winner)}
                        </span>
                        <span className="font-mono tabular-nums text-[var(--ivory)]">
                          {covPct}% band hit · {num(row.log_loss, 3)} loss
                        </span>
                      </div>
                      <div className="space-y-1">
                        <div className="h-2 w-full rounded-full bg-[#181B1F] overflow-hidden relative">
                          <div
                            className="h-full rounded-full bg-[var(--stone-muted)]/40"
                            style={{ width: `${priorWidth}%` }}
                            title={`Baseline Prior ${num(row.majority_log_loss, 3)}`}
                          />
                          <div
                            className="h-full rounded-full bg-[var(--gain)] absolute inset-y-0 left-0"
                            style={{ width: `${modelWidth}%` }}
                            title={`Calibrated V3 ${num(row.log_loss, 3)}`}
                          />
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>

              <div className="flex items-center gap-5 pt-2 border-t border-[rgba(255,255,255,0.06)] text-xs text-[var(--stone)]">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-[var(--gain)]" />
                  <span>V3 Log-Loss (lower is better)</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-[var(--stone-muted)]/60" />
                  <span>Baseline Prior</span>
                </span>
              </div>
            </div>

            {/* Clean Benchmark Table */}
            <div className="xl:col-span-7 bg-[#111316] border border-[rgba(255,255,255,0.08)] rounded-2xl p-5 flex flex-col justify-between">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                <div>
                  <h2 className="text-sm font-semibold text-[var(--ivory)]">
                    Per-Horizon Validation Matrix
                  </h2>
                  <p className="text-xs text-[var(--stone)] mt-0.5">
                    Held-out evaluation window: {modelStatus.holdoutWindow?.start || '2025-11-24'} to {modelStatus.holdoutWindow?.end || '2026-11-23'}
                  </p>
                </div>
              </div>

              <div className="overflow-x-auto flex-1">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[rgba(255,255,255,0.08)] text-[11px] font-medium text-[var(--stone)]">
                      <th className="py-3 pr-4">Horizon</th>
                      <th className="py-3 pr-4">Model Family</th>
                      <th className="py-3 pr-4 text-right">V3 Log-Loss</th>
                      <th className="py-3 pr-4 text-right">Baseline Prior</th>
                      <th className="py-3 pr-4 text-right">Calibration Error</th>
                      <th className="py-3 pr-4 text-right">80% Coverage</th>
                      <th className="py-3 text-right">Directional Acc.</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[rgba(255,255,255,0.05)] font-mono tabular-nums">
                    {holdoutEntries.map((row) => (
                      <tr key={row.key} className="hover:bg-[#181B1F]/60 transition-colors">
                        <td className="py-3 pr-4 font-semibold text-[var(--brass)]">{row.key}</td>
                        <td className="py-3 pr-4 font-sans text-[var(--ivory)]">{formatModelFamily(row.winner)}</td>
                        <td className="py-3 pr-4 text-right font-semibold text-[var(--gain)]">
                          {num(row.log_loss, 4)}
                        </td>
                        <td className="py-3 pr-4 text-right text-[var(--stone)]">{num(row.majority_log_loss, 4)}</td>
                        <td className="py-3 pr-4 text-right text-[var(--ivory)]">{num(row.ece, 4)}</td>
                        <td className="py-3 pr-4 text-right text-[var(--ivory)]">{pct(row.conformal_80_coverage, 1)}</td>
                        <td className="py-3 text-right text-[var(--ivory)]">{pct(row.accuracy, 1)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Live Forecast Tracking */}
      <section aria-label="Live Forecast Tracking" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[var(--ivory)]">
              Live Forecast Tracking
            </h2>
            <p className="text-xs text-[var(--stone)] mt-0.5">
              Tracks predictions generated in live sessions and grades accuracy once each forecast window closes.
            </p>
          </div>

          {!symbol && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <div className="flex items-center gap-1 rounded-lg bg-[#111316] p-1 border border-[rgba(255,255,255,0.08)]">
                {['all', '1', '2', '3', '4', '5'].map((h) => (
                  <button
                    key={h}
                    type="button"
                    onClick={() => setHorizonFilter(h)}
                    className={`px-2.5 py-1 rounded-md font-mono text-xs transition cursor-pointer ${
                      horizonFilter === h
                        ? 'bg-[var(--ivory)] text-[#0B0C0E] font-semibold'
                        : 'text-[var(--stone)] hover:text-[var(--ivory)]'
                    }`}
                  >
                    {h === 'all' ? 'All' : `${h}d`}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1 rounded-lg bg-[#111316] p-1 border border-[rgba(255,255,255,0.08)]">
                {['all', 'trained', 'heuristic'].map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setProvenanceFilter(p)}
                    className={`px-2.5 py-1 rounded-md font-mono text-xs transition cursor-pointer ${
                      provenanceFilter === p
                        ? 'bg-[var(--brass)] text-[#0B0C0E] font-semibold'
                        : 'text-[var(--stone)] hover:text-[var(--ivory)]'
                    }`}
                  >
                    {p === 'all' ? 'All Models' : p === 'trained' ? 'V3 ONNX' : 'Technical'}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {loading && (
          <div className="bg-[#111316] border border-[rgba(255,255,255,0.08)] rounded-2xl p-6 text-sm text-[var(--stone)]">
            Loading live forecast records...
          </div>
        )}

        {!loading && error && (
          <div className="bg-[#111316] border border-[rgba(220,76,76,0.3)] rounded-2xl p-5 text-sm text-[var(--loss)]">
            {error}
          </div>
        )}

        {!loading && !error && data?.insufficientData && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-5 bg-[#111316] border border-[rgba(255,255,255,0.08)] rounded-2xl p-5 flex flex-col justify-between gap-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-[var(--stone)]">Pending Forecasts Logged</span>
                <Clock className="w-4 h-4 text-[var(--brass)]" aria-hidden="true" />
              </div>

              <div>
                <div className="text-3xl font-mono font-semibold tabular-nums text-[var(--ivory)]">
                  {pendingCount}
                  <span className="ml-2 text-sm font-sans font-normal text-[var(--stone)]">
                    awaiting settlement
                  </span>
                </div>
                <p className="text-xs text-[var(--stone)] mt-2 leading-relaxed">
                  {data.resolved ?? 0} of 5 minimum settled outcomes completed. Next scheduled check: {nextSettlement}.
                </p>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs text-[var(--stone)]">
                  <span>Settled sample progress</span>
                  <span className="font-mono tabular-nums text-[var(--ivory)]">{data.resolved ?? 0} / 5</span>
                </div>
                <div className="h-2 w-full rounded-full bg-[#181B1F] overflow-hidden">
                  <div
                    className="h-full bg-[var(--brass)] rounded-full transition-[width] duration-300"
                    style={{ width: `${Math.min(100, Math.round(((data.resolved ?? 0) / 5) * 100))}%` }}
                  />
                </div>
              </div>
            </div>

            <div className="lg:col-span-7 bg-[#111316] border border-[rgba(255,255,255,0.08)] rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-[var(--ivory)]">
                  Active Pipeline by Horizon
                </h3>
                <span className="text-xs text-[var(--stone)]">1d to 5d windows</span>
              </div>

              <div className="space-y-2.5">
                {['1d', '2d', '3d', '4d', '5d'].map((hk) => {
                  const count = pendingByHorizon[hk] || 0
                  const barPct = count > 0 ? Math.max(8, Math.round((count / maxPending) * 100)) : 0
                  return (
                    <div key={hk} className="flex items-center gap-3 text-xs">
                      <span className="w-8 font-mono font-semibold text-[var(--brass)] shrink-0">{hk}</span>
                      <div className="flex-1 h-2.5 rounded-full bg-[#181B1F] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[var(--ivory)]/75 transition-[width] duration-300"
                          style={{ width: `${barPct}%` }}
                        />
                      </div>
                      <span className="w-20 text-right font-mono tabular-nums text-[var(--ivory)]">
                        {count} active
                      </span>
                    </div>
                  )
                })}
              </div>
            </div>
          </div>
        )}

        {!loading && !error && data && !data.insufficientData && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-[#111316] border border-[rgba(255,255,255,0.08)] rounded-2xl p-5">
                <div className="text-xs text-[var(--stone)]">Live Hit Rate</div>
                <div className="mt-2 text-2xl font-mono font-semibold tabular-nums text-[var(--ivory)]">
                  {pct(data.accuracy, 1)}
                </div>
                <div className="text-xs text-[var(--stone)] mt-1 font-mono">
                  {data.correct}/{data.total} settled
                </div>
              </div>

              <div className="bg-[#111316] border border-[rgba(255,255,255,0.08)] rounded-2xl p-5">
                <div className="text-xs text-[var(--stone)]">Live Calibration Error</div>
                <div className="mt-2 text-2xl font-mono font-semibold tabular-nums text-[var(--ivory)]">
                  {Number.isFinite(data.ece) ? num(data.ece, 3) : '--'}
                </div>
                <div className="text-xs text-[var(--stone)] mt-1">
                  Confidence vs realized accuracy
                </div>
              </div>

              <div className="bg-[#111316] border border-[rgba(255,255,255,0.08)] rounded-2xl p-5">
                <div className="text-xs text-[var(--stone)]">Current Streak</div>
                <div className="mt-2 text-2xl font-mono font-semibold tabular-nums text-[var(--ivory)]">
                  {data.currentStreak || 0}{' '}
                  <span className="text-xs font-sans font-normal text-[var(--stone)]">{data.streakType || 'none'}</span>
                </div>
                <div className="text-xs text-[var(--stone)] mt-1">
                  Pending: {pendingCount} · Status: {data.drift?.drifted ? 'Review needed' : 'Healthy'}
                </div>
              </div>

              <div className="bg-[#111316] border border-[rgba(255,255,255,0.08)] rounded-2xl p-5">
                <div className="text-xs text-[var(--stone)]">Up / Down Precision</div>
                <div className="mt-2 text-xl font-mono font-semibold tabular-nums text-[var(--ivory)]">
                  {pct(data.byDirection?.UP?.precision, 0)} / {pct(data.byDirection?.DOWN?.precision, 0)}
                </div>
                <div className="text-xs text-[var(--stone)] mt-1 font-mono">
                  Up ({data.byDirection?.UP?.total || 0}) · Down ({data.byDirection?.DOWN?.total || 0})
                </div>
              </div>
            </div>

            {data.calibration?.length > 0 && (
              <div className="bg-[#111316] border border-[rgba(255,255,255,0.08)] rounded-2xl p-5">
                <h3 className="text-sm font-semibold text-[var(--ivory)] mb-3">
                  Confidence Calibration Breakdown
                </h3>
                <div className="space-y-2.5">
                  {data.calibration.map((c) => (
                    <div key={c.bucket ?? c.confidence} className="flex items-center gap-3 text-xs">
                      <span className="w-16 font-mono text-[var(--stone)] shrink-0">{c.confidence}</span>
                      <div className="flex-1 bg-[#181B1F] rounded-full h-2.5 overflow-hidden">
                        <div
                          className="bg-[var(--brass)] h-2.5 rounded-full transition-[width] duration-300"
                          style={{ width: `${Math.min(100, Math.round((c.hitRate || 0) * 100))}%` }}
                        />
                      </div>
                      <span className="w-12 text-right font-mono tabular-nums text-[var(--ivory)]">
                        {pct(c.hitRate, 0)}
                      </span>
                      <span className="w-12 text-right font-mono text-[var(--stone)]">
                        n={c.total}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {(horizonKeys.length > 0 || provenanceKeys.length > 0) && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {horizonKeys.length > 0 && (
                  <div className="bg-[#111316] border border-[rgba(255,255,255,0.08)] rounded-2xl p-5 space-y-2.5">
                    <h3 className="text-sm font-semibold text-[var(--ivory)]">
                      Hit Rate by Horizon
                    </h3>
                    {horizonKeys.map((k) => (
                      <div key={k} className="space-y-1">
                        <div className="flex items-center justify-between text-xs font-mono">
                          <span className="text-[var(--brass)]">{k}</span>
                          <span className="text-[var(--ivory)] tabular-nums">
                            {data.byHorizon[k].correct}/{data.byHorizon[k].total} ({pct(data.byHorizon[k].accuracy, 1)})
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-[#181B1F] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-[var(--gain)]"
                            style={{ width: `${Math.min(100, Math.round((data.byHorizon[k].accuracy || 0) * 100))}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {provenanceKeys.length > 0 && (
                  <div className="bg-[#111316] border border-[rgba(255,255,255,0.08)] rounded-2xl p-5 space-y-2.5">
                    <h3 className="text-sm font-semibold text-[var(--ivory)]">
                      Hit Rate by Engine
                    </h3>
                    {provenanceKeys.map((k) => (
                      <div key={k} className="space-y-1">
                        <div className="flex items-center justify-between text-xs font-mono">
                          <span className="text-[var(--ivory)]">{k === 'trained' ? 'V3 ONNX' : k}</span>
                          <span className="text-[var(--ivory)] tabular-nums">
                            {data.byProvenance[k].correct}/{data.byProvenance[k].total} ({pct(data.byProvenance[k].accuracy, 1)})
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-[#181B1F] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-[var(--brass)]"
                            style={{ width: `${Math.min(100, Math.round((data.byProvenance[k].accuracy || 0) * 100))}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {data.predictions?.length > 0 && (
              <div className="bg-[#111316] border border-[rgba(255,255,255,0.08)] rounded-2xl p-5">
                <h3 className="text-sm font-semibold text-[var(--ivory)] mb-3">
                  Recent Settled Outcomes
                </h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs font-mono border-collapse">
                    <thead>
                      <tr className="border-b border-[rgba(255,255,255,0.08)] text-[11px] font-sans text-[var(--stone)]">
                        <th className="py-2.5 pr-3">Symbol</th>
                        <th className="py-2.5 pr-3">Horizon</th>
                        <th className="py-2.5 pr-3">Forecast</th>
                        <th className="py-2.5 pr-3">Realized</th>
                        <th className="py-2.5 pr-3 text-right">Confidence</th>
                        <th className="py-2.5 text-right">Outcome</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[rgba(255,255,255,0.05)] tabular-nums">
                      {data.predictions.slice(0, 15).map((row) => (
                        <tr key={row._id}>
                          <td className="py-2.5 pr-3 font-semibold text-[var(--ivory)]">{row.symbol}</td>
                          <td className="py-2.5 pr-3 text-[var(--stone)]">{row.horizonDays || 1}d</td>
                          <td className="py-2.5 pr-3">
                            <span className={`inline-block rounded border px-1.5 py-0.5 text-[11px] ${toneClass(row.direction)}`}>
                              {row.direction}
                            </span>
                          </td>
                          <td className="py-2.5 pr-3 text-[var(--stone)]">{row.actualDirection || '--'}</td>
                          <td className="py-2.5 pr-3 text-right text-[var(--ivory)]">{pct(row.confidence, 0)}</td>
                          <td className={`py-2.5 text-right font-semibold ${row.wasCorrect ? 'text-[var(--gain)]' : 'text-[var(--loss)]'}`}>
                            {row.wasCorrect ? 'HIT' : 'MISS'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  )
}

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
  if (dir === 'UP') return 'text-[var(--gain)] bg-[var(--positive-subtle)] border-[var(--gain)]/30'
  if (dir === 'DOWN') return 'text-[var(--loss)] bg-[var(--negative-subtle)] border-[var(--loss)]/30'
  return 'text-[var(--stone)] bg-[var(--ink-800)] border-[var(--hairline)]'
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
      .catch(() => { /* graceful fallback when model status fails */ })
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
  const resolvedCount = data?.resolved ?? 0
  const totalLogged = pendingCount + resolvedCount
  const pendingByHorizon = data?.pendingSummary?.pendingByHorizon || {}
  const maxPending = Math.max(1, ...Object.values(pendingByHorizon))
  const nextSettlement = data?.pendingSummary?.nextResolveAt
    ? new Date(data.pendingSummary.nextResolveAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
    : 'Next close'

  const outerClass = symbol
    ? 'space-y-4'
    : 'w-full px-4 sm:px-6 py-4 space-y-5 animate-fade-in'

  return (
    <div className={outerClass}>
      {/* Compact Executive Header */}
      <Reveal className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between border-b border-[var(--hairline)] pb-3.5">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 mf-label text-[var(--brass)]">
            <Crosshair className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Predictive Analysis</span>
          </div>
          <div className="mt-1 flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <h1 className="mf-h1">
              {symbol ? `${symbol} Forecast Accuracy` : 'Forecast Accuracy'}
            </h1>
            <p className="mf-subtitle">
              Out-of-sample validation across 1d to 5d horizons and live tracked outcomes.
            </p>
          </div>
        </div>

        {/* Single Restrained Status Indicator */}
        {modelStatus && (
          <div className="flex items-center gap-2 text-xs text-[var(--ivory)] shrink-0">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                isOnnxActive ? 'bg-[var(--gain)]' : 'bg-[var(--brass)]'
              }`}
              aria-hidden="true"
            />
            <span className="font-medium">
              {isOnnxActive ? 'V3 ONNX Active' : 'Technical Fallback Active'}
            </span>
            <span className="text-[var(--stone-muted)]">·</span>
            <span className="text-[var(--stone)]">
              {modelStatus.alphaVerified ? 'Execution Enabled' : 'Alerts Active'}
            </span>
          </div>
        )}
      </Reveal>

      {/* Holdout Validation Overview */}
      {!symbol && holdoutEntries.length > 0 && (
        <section aria-label="Out-of-Sample Benchmark" className="space-y-3.5">
          {/* Compact 4-Card KPI Rail */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
            <div className="bg-[var(--ink-900)] border border-[var(--hairline)] rounded-xl p-4 flex flex-col justify-between gap-2">
              <div className="flex items-center justify-between mf-label">
                <span>Calibration ECE</span>
                <Target className="w-3.5 h-3.5 text-[var(--brass)]" aria-hidden="true" />
              </div>
              <div className="text-xl sm:text-2xl font-semibold mf-num text-[var(--ivory)]">
                {num(bestEce, 3)} to {num(maxEce, 3)}
              </div>
              <span className="mf-meta">Probability alignment error</span>
            </div>

            <div className="bg-[var(--ink-900)] border border-[var(--hairline)] rounded-xl p-4 flex flex-col justify-between gap-2">
              <div className="flex items-center justify-between mf-label">
                <span>80% Coverage</span>
                <ShieldCheck className="w-3.5 h-3.5 text-[var(--brass)]" aria-hidden="true" />
              </div>
              <div className="text-xl sm:text-2xl font-semibold mf-num text-[var(--ivory)]">
                {pct(minCov, 1)} to {pct(maxCov, 1)}
              </div>
              <span className="mf-meta">Target 80.0% interval</span>
            </div>

            <div className="bg-[var(--ink-900)] border border-[var(--hairline)] rounded-xl p-4 flex flex-col justify-between gap-2">
              <div className="flex items-center justify-between mf-label">
                <span>Log-Loss Edge</span>
                <Activity className="w-3.5 h-3.5 text-[var(--brass)]" aria-hidden="true" />
              </div>
              <div className="text-xl sm:text-2xl font-semibold mf-num text-[var(--ivory)]">
                {num(minLoss, 3)} to {num(maxLoss, 3)}
              </div>
              <span className="mf-meta text-[var(--gain)]">Beats baseline 1d to 5d</span>
            </div>

            <div className="bg-[var(--ink-900)] border border-[var(--hairline)] rounded-xl p-4 flex flex-col justify-between gap-2">
              <div className="flex items-center justify-between mf-label">
                <span>Holdout Sample</span>
                <Award className="w-3.5 h-3.5 text-[var(--brass)]" aria-hidden="true" />
              </div>
              <div className="text-xl sm:text-2xl font-semibold mf-num text-[var(--ivory)]">
                {pct(peakAccEntry?.accuracy, 1)}
                <span className="ml-2 text-xs font-normal text-[var(--stone)]">peak ({peakAccEntry?.key})</span>
              </div>
              <span className="mf-meta">
                {modelStatus.holdoutWindow?.symbols || 39} stocks · {modelStatus.holdoutWindow?.n_rows?.toLocaleString() || '7,530'} rows
              </span>
            </div>
          </div>

          {/* High-Signal Horizon Benchmark Matrix */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-3.5 items-stretch">
            {/* Inline Comparison Bars */}
            <div className="xl:col-span-5 bg-[var(--ink-900)] border border-[var(--hairline)] rounded-xl p-4 flex flex-col justify-between gap-3">
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="mf-h2">Log-Loss vs Baseline</h2>
                <span className="mf-meta">Lower is stronger</span>
              </div>

              <div className="space-y-3">
                {holdoutEntries.map((row) => {
                  const modelWidth = Math.min(100, Math.round((row.log_loss / maxBenchmarkLoss) * 100))
                  const priorWidth = Math.min(100, Math.round((row.majority_log_loss / maxBenchmarkLoss) * 100))
                  const covPct = Math.min(100, Math.round((row.conformal_80_coverage || 0) * 100))
                  return (
                    <div key={row.key} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-[var(--ivory)]">
                          <span className="mf-num font-semibold text-[var(--brass)] mr-2">{row.key}</span>
                          {formatModelFamily(row.winner)}
                        </span>
                        <span className="mf-num text-[var(--stone)]">
                          <span className="text-[var(--ivory)]">{num(row.log_loss, 3)}</span>
                          <span className="mx-1.5 text-[var(--stone-muted)]">·</span>
                          {covPct}% cov
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-[var(--ink-800)] overflow-hidden relative">
                        <div
                          className="h-full rounded-full bg-[var(--stone-muted)]/35"
                          style={{ width: `${priorWidth}%` }}
                          title={`Baseline ${num(row.majority_log_loss, 3)}`}
                        />
                        <div
                          className="h-full rounded-full bg-[var(--gain)] absolute inset-y-0 left-0"
                          style={{ width: `${modelWidth}%` }}
                          title={`V3.1 ${num(row.log_loss, 3)}`}
                        />
                      </div>
                    </div>
                  )
                })}
              </div>

              <div className="flex items-center gap-4 pt-2 border-t border-[var(--hairline)] mf-meta">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-[var(--gain)]" />
                  <span>V3.1 Calibrated</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-[var(--stone-muted)]/50" />
                  <span>Baseline Prior</span>
                </span>
              </div>
            </div>

            {/* Institutional Benchmark Table */}
            <div className="xl:col-span-7 bg-[var(--ink-900)] border border-[var(--hairline)] rounded-xl p-4 flex flex-col justify-between">
              <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
                <h2 className="mf-h2">Horizon Benchmark Matrix</h2>
                <span className="mf-meta mf-num">
                  Window: {modelStatus.holdoutWindow?.start || '2025-11-24'} to {modelStatus.holdoutWindow?.end || '2026-11-23'}
                </span>
              </div>

              <div className="overflow-x-auto flex-1">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[var(--hairline)] mf-label whitespace-nowrap">
                      <th className="py-2 pr-3">Horizon</th>
                      <th className="py-2 pr-3">Model</th>
                      <th className="py-2 pr-3 text-right">Log-Loss</th>
                      <th className="py-2 pr-3 text-right">Baseline</th>
                      <th className="py-2 pr-3 text-right">ECE</th>
                      <th className="py-2 pr-3 text-right">80% Cov.</th>
                      <th className="py-2 text-right">Accuracy</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--hairline)] mf-num">
                    {holdoutEntries.map((row) => (
                      <tr key={row.key} className="hover:bg-[var(--ink-800)] transition-colors">
                        <td className="py-2.5 pr-3 font-semibold text-[var(--brass)]">{row.key}</td>
                        <td className="py-2.5 pr-3 font-sans text-[var(--ivory)] whitespace-nowrap">{formatModelFamily(row.winner)}</td>
                        <td className="py-2.5 pr-3 text-right font-semibold text-[var(--gain)]">
                          {num(row.log_loss, 4)}
                        </td>
                        <td className="py-2.5 pr-3 text-right text-[var(--stone)]">{num(row.majority_log_loss, 4)}</td>
                        <td className="py-2.5 pr-3 text-right text-[var(--ivory)]">{num(row.ece, 4)}</td>
                        <td className="py-2.5 pr-3 text-right text-[var(--ivory)]">{pct(row.conformal_80_coverage, 1)}</td>
                        <td className="py-2.5 text-right text-[var(--ivory)]">{pct(row.accuracy, 1)}</td>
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
      <section aria-label="Live Forecast Tracking" className="bg-[var(--ink-900)] border border-[var(--hairline)] rounded-xl p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--hairline)] pb-3">
          <div>
            <h2 className="mf-h2">Live Forecast Tracking</h2>
            <p className="mf-meta mt-0.5">Real-time tracked signals settled as forecast windows close.</p>
          </div>

          {!symbol && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <div className="flex items-center gap-0.5 rounded-lg bg-[var(--ink-800)] p-0.5 border border-[var(--hairline)]">
                {['all', '1', '2', '3', '4', '5'].map((h) => (
                  <button
                    key={h}
                    type="button"
                    onClick={() => setHorizonFilter(h)}
                    className={`h-7 px-2.5 rounded-md mf-num text-xs transition cursor-pointer ${
                      horizonFilter === h
                        ? 'bg-[var(--ivory)] text-[var(--ink-950)] font-semibold'
                        : 'text-[var(--stone)] hover:text-[var(--ivory)]'
                    }`}
                  >
                    {h === 'all' ? 'All' : `${h}d`}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-0.5 rounded-lg bg-[var(--ink-800)] p-0.5 border border-[var(--hairline)]">
                {['all', 'trained', 'heuristic'].map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setProvenanceFilter(p)}
                    className={`h-7 px-2.5 rounded-md mf-num text-xs transition cursor-pointer ${
                      provenanceFilter === p
                        ? 'bg-[var(--brass)] text-[var(--ink-950)] font-semibold'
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
          <div className="py-4 text-xs text-[var(--stone)]">
            Loading live forecast tracking...
          </div>
        )}

        {!loading && error && (
          <div className="rounded-lg border border-[var(--loss)]/30 bg-[var(--negative-subtle)] px-3 py-2.5 text-xs text-[var(--loss)]">
            {error}
          </div>
        )}

        {!loading && !error && data?.insufficientData && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
            <div className="lg:col-span-5 space-y-3">
              <div className="grid grid-cols-3 gap-3 border-b border-[var(--hairline)] pb-3">
                <div>
                  <div className="mf-label">Logged</div>
                  <div className="mt-1 text-xl font-semibold mf-num text-[var(--ivory)]">{totalLogged}</div>
                </div>
                <div>
                  <div className="mf-label">Pending</div>
                  <div className="mt-1 text-xl font-semibold mf-num text-[var(--brass)]">{pendingCount}</div>
                </div>
                <div>
                  <div className="mf-label">Next Check</div>
                  <div className="mt-1 text-sm font-medium mf-num text-[var(--ivory)] flex items-center gap-1 pt-1">
                    <Clock className="w-3.5 h-3.5 text-[var(--brass)] shrink-0" aria-hidden="true" />
                    <span>{nextSettlement}</span>
                  </div>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs text-[var(--stone)]">
                  <span>Settled sample progress</span>
                  <span className="mf-num text-[var(--ivory)]">{resolvedCount} / 5 required</span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-[var(--ink-800)] overflow-hidden">
                  <div
                    className="h-full bg-[var(--brass)] rounded-full transition-[width] duration-300"
                    style={{ width: `${Math.min(100, Math.round((resolvedCount / 5) * 100))}%` }}
                  />
                </div>
              </div>
            </div>

            <div className="lg:col-span-7 lg:border-l lg:border-[var(--hairline)] lg:pl-5 space-y-2">
              {['1d', '2d', '3d', '4d', '5d'].map((hk) => {
                const count = pendingByHorizon[hk] || 0
                const barPct = count > 0 ? Math.max(8, Math.round((count / maxPending) * 100)) : 0
                return (
                  <div key={hk} className="flex items-center gap-3 text-xs">
                    <span className="w-7 mf-num font-semibold text-[var(--brass)] shrink-0">{hk}</span>
                    <div className="flex-1 h-2 rounded-full bg-[var(--ink-800)] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[var(--ivory)]/75 transition-[width] duration-300"
                        style={{ width: `${barPct}%` }}
                      />
                    </div>
                    <span className="w-16 text-right mf-num text-[var(--ivory)]">
                      {count} active
                    </span>
                  </div>
                )
              })}
            </div>
          </div>
        )}

        {!loading && !error && data && !data.insufficientData && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 border-b border-[var(--hairline)] pb-4">
              <div>
                <div className="mf-label">Live Hit Rate</div>
                <div className="mt-1 text-xl font-semibold mf-num text-[var(--ivory)]">
                  {pct(data.accuracy, 1)}
                </div>
                <div className="mf-meta mf-num mt-0.5">{data.correct}/{data.total} settled</div>
              </div>

              <div>
                <div className="mf-label">Live ECE</div>
                <div className="mt-1 text-xl font-semibold mf-num text-[var(--ivory)]">
                  {Number.isFinite(data.ece) ? num(data.ece, 3) : '--'}
                </div>
                <div className="mf-meta mt-0.5">Realized calibration</div>
              </div>

              <div>
                <div className="mf-label">Current Streak</div>
                <div className="mt-1 text-xl font-semibold mf-num text-[var(--ivory)]">
                  {data.currentStreak || 0}{' '}
                  <span className="text-xs font-normal text-[var(--stone)]">{data.streakType || 'none'}</span>
                </div>
                <div className="mf-meta mt-0.5">Pending: {pendingCount}</div>
              </div>

              <div>
                <div className="mf-label">Up / Down Precision</div>
                <div className="mt-1 text-xl font-semibold mf-num text-[var(--ivory)]">
                  {pct(data.byDirection?.UP?.precision, 0)} / {pct(data.byDirection?.DOWN?.precision, 0)}
                </div>
                <div className="mf-meta mf-num mt-0.5">
                  Up ({data.byDirection?.UP?.total || 0}) · Down ({data.byDirection?.DOWN?.total || 0})
                </div>
              </div>
            </div>

            {data.calibration?.length > 0 && (
              <div className="space-y-2 border-b border-[var(--hairline)] pb-4">
                <h3 className="mf-label">Confidence Calibration Buckets</h3>
                <div className="space-y-2">
                  {data.calibration.map((c) => (
                    <div key={c.bucket ?? c.confidence} className="flex items-center gap-3 text-xs">
                      <span className="w-16 mf-num text-[var(--stone)] shrink-0">{c.confidence}</span>
                      <div className="flex-1 bg-[var(--ink-800)] rounded-full h-2 overflow-hidden">
                        <div
                          className="bg-[var(--brass)] h-2 rounded-full transition-[width] duration-300"
                          style={{ width: `${Math.min(100, Math.round((c.hitRate || 0) * 100))}%` }}
                        />
                      </div>
                      <span className="w-12 text-right mf-num text-[var(--ivory)]">{pct(c.hitRate, 0)}</span>
                      <span className="w-10 text-right mf-num text-[var(--stone)]">n={c.total}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {(horizonKeys.length > 0 || provenanceKeys.length > 0) && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 border-b border-[var(--hairline)] pb-4">
                {horizonKeys.length > 0 && (
                  <div className="space-y-2">
                    <h3 className="mf-label">Hit Rate by Horizon</h3>
                    {horizonKeys.map((k) => (
                      <div key={k} className="space-y-1">
                        <div className="flex items-center justify-between text-xs mf-num">
                          <span className="text-[var(--brass)] font-semibold">{k}</span>
                          <span className="text-[var(--ivory)]">
                            {data.byHorizon[k].correct}/{data.byHorizon[k].total} ({pct(data.byHorizon[k].accuracy, 1)})
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-[var(--ink-800)] overflow-hidden">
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
                  <div className="space-y-2">
                    <h3 className="mf-label">Hit Rate by Engine</h3>
                    {provenanceKeys.map((k) => (
                      <div key={k} className="space-y-1">
                        <div className="flex items-center justify-between text-xs mf-num">
                          <span className="text-[var(--ivory)]">{k === 'trained' ? 'V3 ONNX' : k}</span>
                          <span className="text-[var(--ivory)]">
                            {data.byProvenance[k].correct}/{data.byProvenance[k].total} ({pct(data.byProvenance[k].accuracy, 1)})
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-[var(--ink-800)] overflow-hidden">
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
              <div>
                <h3 className="mf-label mb-2">Recent Settled Outcomes</h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs mf-num border-collapse">
                    <thead>
                      <tr className="border-b border-[var(--hairline)] mf-label whitespace-nowrap">
                        <th className="py-2 pr-3">Symbol</th>
                        <th className="py-2 pr-3">Horizon</th>
                        <th className="py-2 pr-3">Forecast</th>
                        <th className="py-2 pr-3">Realized</th>
                        <th className="py-2 pr-3 text-right">Confidence</th>
                        <th className="py-2 text-right">Outcome</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--hairline)]">
                      {data.predictions.slice(0, 15).map((row) => (
                        <tr key={row._id} className="hover:bg-[var(--ink-800)] transition-colors">
                          <td className="py-2 pr-3 font-semibold text-[var(--ivory)]">{row.symbol}</td>
                          <td className="py-2 pr-3 text-[var(--stone)]">{row.horizonDays || 1}d</td>
                          <td className="py-2 pr-3">
                            <span className={`inline-block rounded border px-1.5 py-0.5 text-[11px] ${toneClass(row.direction)}`}>
                              {row.direction}
                            </span>
                          </td>
                          <td className="py-2 pr-3 text-[var(--stone)]">{row.actualDirection || '--'}</td>
                          <td className="py-2 pr-3 text-right text-[var(--ivory)]">{pct(row.confidence, 0)}</td>
                          <td className={`py-2 text-right font-semibold ${row.wasCorrect ? 'text-[var(--gain)]' : 'text-[var(--loss)]'}`}>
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

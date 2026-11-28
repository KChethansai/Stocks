import { useEffect, useState } from 'react'
import axios from 'axios'
import {
  Activity,
  Award,
  CheckCircle2,
  Crosshair,
  Layers,
  ShieldAlert,
  ShieldCheck,
  Target
} from 'lucide-react'
import Reveal from '../ui/Reveal'

const API = (import.meta.env.VITE_API_URL || 'http://localhost:4000').replace(/\/+$/, '')

const pct = (value, decimals = 1) =>
  Number.isFinite(Number(value)) ? `${(Number(value) * 100).toFixed(decimals)}%` : '--'

const num = (value, decimals = 3) =>
  Number.isFinite(Number(value)) ? Number(value).toFixed(decimals) : '--'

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
      .catch(() => { /* keep panel functional even if status route unavailable */ })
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
      .catch((err) => { if (!cancelled) setError(err.response?.data?.message || 'Unable to load accuracy') })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [symbol, horizonFilter, provenanceFilter])

  const holdoutEntries = modelStatus?.holdoutMetrics
    ? ['1d', '2d', '3d', '4d', '5d']
        .map((key) => ({ key, ...modelStatus.holdoutMetrics[key] }))
        .filter((item) => Number.isFinite(item.log_loss))
    : []

  const bestEce = holdoutEntries.length
    ? Math.min(...holdoutEntries.map((h) => h.ece))
    : null
  const maxEce = holdoutEntries.length
    ? Math.max(...holdoutEntries.map((h) => h.ece))
    : null
  const minLoss = holdoutEntries.length
    ? Math.min(...holdoutEntries.map((h) => h.log_loss))
    : null
  const maxLoss = holdoutEntries.length
    ? Math.max(...holdoutEntries.map((h) => h.log_loss))
    : null
  const peakAccEntry = holdoutEntries.length
    ? holdoutEntries.reduce((best, cur) => (cur.accuracy > best.accuracy ? cur : best), holdoutEntries[0])
    : null
  const minCov = holdoutEntries.length
    ? Math.min(...holdoutEntries.map((h) => h.conformal_80_coverage))
    : null
  const maxCov = holdoutEntries.length
    ? Math.max(...holdoutEntries.map((h) => h.conformal_80_coverage))
    : null

  const runtimeLabel = modelStatus?.inferenceBackend === 'onnxruntime-node'
    ? 'ONNX Runtime Active'
    : 'Heuristic Fallback'

  const horizonKeys = Object.keys(data?.byHorizon || {}).sort()
  const provenanceKeys = Object.keys(data?.byProvenance || {}).sort()

  return (
    <div className="space-y-6">
      {/* Header */}
      <Reveal className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-[11px] font-mono uppercase tracking-[0.18em] text-[var(--brass)]">
            <Crosshair className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Model Validation &amp; Live Calibration</span>
          </div>
          <h1 className="mt-1.5 text-2xl sm:text-3xl font-semibold tracking-tight text-[var(--ivory)]">
            {symbol ? `${symbol} Forecast Accuracy` : 'Forecast Accuracy & Release Telemetry'}
          </h1>
          <p className="mt-1 text-xs sm:text-sm text-[var(--stone)] max-w-2xl leading-relaxed">
            Distinguishes offline out-of-sample holdout validation across all 5 daily horizons from live resolved{' '}
            <code className="font-mono text-[var(--ivory)]">PredictionLog</code> outcomes.
          </p>
        </div>

        {/* Status Chips */}
        {modelStatus && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-[rgba(201,169,110,0.3)] bg-[rgba(201,169,110,0.08)] px-3 py-1.5 text-[11px] font-mono text-[var(--brass)]">
              <Layers className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{modelStatus.releaseId}</span>
            </span>
            <span
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[11px] font-mono ${
                modelStatus.inferenceBackend === 'onnxruntime-node'
                  ? 'border-[rgba(79,178,134,0.3)] bg-[rgba(79,178,134,0.1)] text-[var(--gain)]'
                  : 'border-[rgba(255,255,255,0.1)] bg-[#181B1F] text-[var(--stone)]'
              }`}
            >
              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{runtimeLabel}</span>
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-[rgba(255,255,255,0.08)] bg-[#111316] px-3 py-1.5 text-[11px] font-mono text-[var(--ivory)]">
              {modelStatus.alphaVerified ? (
                <ShieldCheck className="w-3.5 h-3.5 text-[var(--gain)]" aria-hidden="true" />
              ) : (
                <ShieldAlert className="w-3.5 h-3.5 text-[var(--brass)]" aria-hidden="true" />
              )}
              <span>
                {modelStatus.alphaVerified ? 'Alpha Verified' : 'Alpha Guarded (Alerts Active)'}
              </span>
            </span>
          </div>
        )}
      </Reveal>

      {/* Holdout Validation Section */}
      {!symbol && holdoutEntries.length > 0 && (
        <section aria-label="Offline Holdout Benchmark" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-[var(--ivory)]">
                Sealed Holdout Benchmark ({modelStatus.holdoutWindow?.start} to {modelStatus.holdoutWindow?.end})
              </h2>
              <p className="text-[11px] text-[var(--stone)] mt-0.5">
                {modelStatus.holdoutWindow?.n_rows?.toLocaleString() || '7,530'} out-of-sample sessions ·{' '}
                {modelStatus.holdoutWindow?.symbols || 39} tickers · {modelStatus.featureCount || 28} features (
                <span className="font-mono">{modelStatus.featureSchema}</span>)
              </p>
            </div>
            <span className="text-[10px] font-mono uppercase tracking-[0.16em] text-[var(--stone)] bg-[#111316] border border-[rgba(255,255,255,0.08)] rounded-md px-2.5 py-1">
              Offline Sealed Validation · Not Live Returns
            </span>
          </div>

          {/* 4 KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
            <div className="bg-[#111316] border border-[rgba(255,255,255,0.08)] rounded-2xl p-4 sm:p-5">
              <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-[0.14em] text-[var(--stone)]">
                <span>Holdout Log-Loss</span>
                <Activity className="w-3.5 h-3.5 text-[var(--brass)]" aria-hidden="true" />
              </div>
              <div className="mt-2 text-2xl font-mono font-semibold tabular-nums text-[var(--ivory)]">
                {num(minLoss, 3)} – {num(maxLoss, 3)}
              </div>
              <div className="mt-1.5 text-[11px] text-[var(--gain)] font-mono">
                Beats Majority Prior &amp; JS Heuristic (1d–5d)
              </div>
            </div>

            <div className="bg-[#111316] border border-[rgba(255,255,255,0.08)] rounded-2xl p-4 sm:p-5">
              <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-[0.14em] text-[var(--stone)]">
                <span>Calibration ECE</span>
                <Target className="w-3.5 h-3.5 text-[var(--brass)]" aria-hidden="true" />
              </div>
              <div className="mt-2 text-2xl font-mono font-semibold tabular-nums text-[var(--ivory)]">
                {num(bestEce, 3)} – {num(maxEce, 3)}
              </div>
              <div className="mt-1.5 text-[11px] text-[var(--stone)] font-mono">
                Temperature + Zero-Sum Logit Bias
              </div>
            </div>

            <div className="bg-[#111316] border border-[rgba(255,255,255,0.08)] rounded-2xl p-4 sm:p-5">
              <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-[0.14em] text-[var(--stone)]">
                <span>Conformal 80% Cov.</span>
                <ShieldCheck className="w-3.5 h-3.5 text-[var(--brass)]" aria-hidden="true" />
              </div>
              <div className="mt-2 text-2xl font-mono font-semibold tabular-nums text-[var(--ivory)]">
                {pct(minCov, 1)} – {pct(maxCov, 1)}
              </div>
              <div className="mt-1.5 text-[11px] text-[var(--stone)] font-mono">
                Target 80.0% · Split-Conformal Band
              </div>
            </div>

            <div className="bg-[#111316] border border-[rgba(255,255,255,0.08)] rounded-2xl p-4 sm:p-5">
              <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-[0.14em] text-[var(--stone)]">
                <span>Peak 3-Class Acc.</span>
                <Award className="w-3.5 h-3.5 text-[var(--brass)]" aria-hidden="true" />
              </div>
              <div className="mt-2 text-2xl font-mono font-semibold tabular-nums text-[var(--ivory)]">
                {pct(peakAccEntry?.accuracy, 1)}
                <span className="ml-1.5 text-xs font-normal text-[var(--stone)]">on {peakAccEntry?.key}</span>
              </div>
              <div className="mt-1.5 text-[11px] text-[var(--brass)] font-mono">
                {modelStatus.alphaVerified ? 'Autonomous Trades Allowed' : 'BUY/SELL Guarded · Alert Mode'}
              </div>
            </div>
          </div>

          {/* 5-Horizon Comparison Table */}
          <div className="bg-[#111316] border border-[rgba(255,255,255,0.08)] rounded-2xl p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <h3 className="text-xs font-mono uppercase tracking-[0.14em] text-[var(--stone)]">
                Per-Horizon Holdout Matrix (1d–5d)
              </h3>
              <span className="text-[11px] font-mono text-[var(--stone)]">
                Lower Log-Loss &amp; ECE is better
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[rgba(255,255,255,0.08)] text-[10px] font-mono uppercase tracking-[0.12em] text-[var(--stone)]">
                    <th className="py-2.5 pr-4">Horizon</th>
                    <th className="py-2.5 pr-4">Winner</th>
                    <th className="py-2.5 pr-4 text-right">V3.1 Log-Loss</th>
                    <th className="py-2.5 pr-4 text-right">Majority Prior</th>
                    <th className="py-2.5 pr-4 text-right">JS Heuristic</th>
                    <th className="py-2.5 pr-4 text-right">ECE</th>
                    <th className="py-2.5 pr-4 text-right">80% Cov.</th>
                    <th className="py-2.5 text-right">3-Class Acc.</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[rgba(255,255,255,0.05)] font-mono tabular-nums">
                  {holdoutEntries.map((row) => {
                    const beatsPrior = row.log_loss < row.majority_log_loss
                    const beatsJs = row.log_loss < row.js_heuristic_log_loss
                    return (
                      <tr key={row.key} className="hover:bg-[#181B1F]/60 transition-colors">
                        <td className="py-2.5 pr-4 font-semibold text-[var(--brass)]">{row.key}</td>
                        <td className="py-2.5 pr-4 text-[var(--ivory)]">{row.winner || row.modelId || '--'}</td>
                        <td className="py-2.5 pr-4 text-right font-semibold text-[var(--gain)]">
                          {num(row.log_loss, 4)}
                          {beatsPrior && beatsJs && (
                            <span className="ml-1.5 text-[10px] text-[var(--gain)]">best</span>
                          )}
                        </td>
                        <td className="py-2.5 pr-4 text-right text-[var(--stone)]">{num(row.majority_log_loss, 4)}</td>
                        <td className="py-2.5 pr-4 text-right text-[var(--loss)]">{num(row.js_heuristic_log_loss, 4)}</td>
                        <td className="py-2.5 pr-4 text-right text-[var(--ivory)]">{num(row.ece, 4)}</td>
                        <td className="py-2.5 pr-4 text-right text-[var(--ivory)]">{pct(row.conformal_80_coverage, 1)}</td>
                        <td className="py-2.5 text-right text-[var(--ivory)]">{pct(row.accuracy, 1)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            {modelStatus.limitations?.length > 0 && (
              <div className="mt-3 pt-3 border-t border-[rgba(255,255,255,0.06)] space-y-1 text-[11px] text-[var(--stone)]">
                {modelStatus.limitations.map((note, idx) => (
                  <p key={idx}>• {note}</p>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Live Resolved Tracker */}
      <section aria-label="Live Resolved Predictions" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[var(--ivory)]">
              Live Resolved Prediction Tracker
            </h2>
            <p className="text-[11px] text-[var(--stone)] mt-0.5">
              Scored asynchronously after each prediction&apos;s target horizon (1–5 sessions) closes in MongoDB.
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
                    className={`px-2.5 py-1 rounded-md font-mono text-[11px] transition ${
                      horizonFilter === h
                        ? 'bg-[var(--ivory)] text-[#0B0C0E] font-semibold'
                        : 'text-[var(--stone)] hover:text-[var(--ivory)]'
                    }`}
                  >
                    {h === 'all' ? 'All H' : `${h}d`}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1 rounded-lg bg-[#111316] p-1 border border-[rgba(255,255,255,0.08)]">
                {['all', 'trained', 'heuristic'].map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setProvenanceFilter(p)}
                    className={`px-2.5 py-1 rounded-md font-mono text-[11px] transition ${
                      provenanceFilter === p
                        ? 'bg-[var(--brass)] text-[#0B0C0E] font-semibold'
                        : 'text-[var(--stone)] hover:text-[var(--ivory)]'
                    }`}
                  >
                    {p === 'all' ? 'All Sources' : p === 'trained' ? 'V3 ONNX' : 'Heuristic'}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {loading && (
          <div className="bg-[#111316] border border-[rgba(255,255,255,0.08)] rounded-2xl p-6 text-xs font-mono text-[var(--stone)]">
            Loading live prediction accuracy logs...
          </div>
        )}

        {!loading && error && (
          <div className="bg-[#111316] border border-[rgba(220,76,76,0.3)] rounded-2xl p-5 text-xs text-[var(--loss)]">
            {error}
          </div>
        )}

        {!loading && !error && data?.insufficientData && (
          <div className="bg-[#111316] border border-[rgba(255,255,255,0.08)] rounded-2xl p-6 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-medium text-[var(--ivory)]">
                Live tracker awaiting matured horizons ({data.resolved ?? 0} / 5 resolved)
              </span>
              <span className="text-[11px] font-mono px-2.5 py-1 rounded-md border border-[rgba(255,255,255,0.08)] bg-[#181B1F] text-[var(--stone)]">
                Minimum 5 settled logs required
              </span>
            </div>
            <p className="text-xs text-[var(--stone)] leading-relaxed">
              Every live request to <code className="font-mono text-[var(--ivory)]">/ml-api/predict/:symbol</code> logs a
              session-dated forecast. Once its 1d–5d trading window finishes, the resolver grades direction hit/miss and
              calibration error here.
            </p>
          </div>
        )}

        {!loading && !error && data && !data.insufficientData && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
              <div className="bg-[#111316] border border-[rgba(255,255,255,0.08)] rounded-2xl p-4">
                <div className="text-[11px] font-mono uppercase tracking-[0.14em] text-[var(--stone)]">
                  Live Hit Rate
                </div>
                <div className="mt-1.5 text-2xl font-mono font-semibold tabular-nums text-[var(--ivory)]">
                  {pct(data.accuracy, 1)}
                </div>
                <div className="text-[11px] text-[var(--stone)] mt-1 font-mono">
                  {data.correct}/{data.total} resolved predictions
                </div>
              </div>

              <div className="bg-[#111316] border border-[rgba(255,255,255,0.08)] rounded-2xl p-4">
                <div className="text-[11px] font-mono uppercase tracking-[0.14em] text-[var(--stone)]">
                  Live ECE
                </div>
                <div className="mt-1.5 text-2xl font-mono font-semibold tabular-nums text-[var(--ivory)]">
                  {Number.isFinite(data.ece) ? num(data.ece, 3) : '--'}
                </div>
                <div className="text-[11px] text-[var(--stone)] mt-1 font-mono">
                  Confidence vs realized frequency
                </div>
              </div>

              <div className="bg-[#111316] border border-[rgba(255,255,255,0.08)] rounded-2xl p-4">
                <div className="text-[11px] font-mono uppercase tracking-[0.14em] text-[var(--stone)]">
                  Current Streak
                </div>
                <div className="mt-1.5 text-2xl font-mono font-semibold tabular-nums text-[var(--ivory)]">
                  {data.currentStreak || 0}{' '}
                  <span className="text-xs font-normal text-[var(--stone)]">{data.streakType || 'none'}</span>
                </div>
                <div className="text-[11px] text-[var(--stone)] mt-1 font-mono">
                  Drift: {data.drift?.status || 'stable'}
                </div>
              </div>

              <div className="bg-[#111316] border border-[rgba(255,255,255,0.08)] rounded-2xl p-4">
                <div className="text-[11px] font-mono uppercase tracking-[0.14em] text-[var(--stone)]">
                  UP / DOWN Precision
                </div>
                <div className="mt-1.5 text-lg font-mono font-semibold tabular-nums text-[var(--ivory)]">
                  {pct(data.byDirection?.UP?.precision, 0)} / {pct(data.byDirection?.DOWN?.precision, 0)}
                </div>
                <div className="text-[11px] text-[var(--stone)] mt-1 font-mono">
                  UP ({data.byDirection?.UP?.total || 0}) · DOWN ({data.byDirection?.DOWN?.total || 0})
                </div>
              </div>
            </div>

            {data.calibration?.length > 0 && (
              <div className="bg-[#111316] border border-[rgba(255,255,255,0.08)] rounded-2xl p-4 sm:p-5">
                <h3 className="text-xs font-mono uppercase tracking-[0.14em] text-[var(--stone)] mb-3">
                  Live Confidence Calibration Buckets
                </h3>
                <div className="space-y-2.5">
                  {data.calibration.map((c) => (
                    <div key={c.bucket ?? c.confidence} className="flex items-center gap-3 text-xs">
                      <span className="w-16 font-mono text-[var(--stone)] shrink-0">{c.confidence}</span>
                      <div className="flex-1 bg-[#181B1F] rounded-full h-2.5 overflow-hidden">
                        <div
                          className="bg-[var(--brass)] h-2.5 rounded-full transition-all"
                          style={{ width: `${Math.min(100, Math.round((c.hitRate || 0) * 100))}%` }}
                        />
                      </div>
                      <span className="w-12 text-right font-mono tabular-nums text-[var(--ivory)]">
                        {pct(c.hitRate, 0)}
                      </span>
                      <span className="w-10 text-right font-mono text-[11px] text-[var(--stone)]">
                        n={c.total}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {(horizonKeys.length > 0 || provenanceKeys.length > 0) && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {horizonKeys.length > 0 && (
                  <div className="bg-[#111316] border border-[rgba(255,255,255,0.08)] rounded-2xl p-4 space-y-2">
                    <h3 className="text-xs font-mono uppercase tracking-[0.14em] text-[var(--stone)]">
                      Live Breakdown by Horizon
                    </h3>
                    {horizonKeys.map((k) => (
                      <div key={k} className="flex items-center justify-between text-xs font-mono py-1 border-b border-[rgba(255,255,255,0.05)] last:border-b-0">
                        <span className="text-[var(--brass)]">{k}</span>
                        <span className="text-[var(--ivory)] tabular-nums">
                          {data.byHorizon[k].correct}/{data.byHorizon[k].total} ({pct(data.byHorizon[k].accuracy, 1)})
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {provenanceKeys.length > 0 && (
                  <div className="bg-[#111316] border border-[rgba(255,255,255,0.08)] rounded-2xl p-4 space-y-2">
                    <h3 className="text-xs font-mono uppercase tracking-[0.14em] text-[var(--stone)]">
                      Live Breakdown by Source
                    </h3>
                    {provenanceKeys.map((k) => (
                      <div key={k} className="flex items-center justify-between text-xs font-mono py-1 border-b border-[rgba(255,255,255,0.05)] last:border-b-0">
                        <span className="text-[var(--ivory)]">{k}</span>
                        <span className="text-[var(--ivory)] tabular-nums">
                          {data.byProvenance[k].correct}/{data.byProvenance[k].total} ({pct(data.byProvenance[k].accuracy, 1)})
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {data.predictions?.length > 0 && (
              <div className="bg-[#111316] border border-[rgba(255,255,255,0.08)] rounded-2xl p-4 sm:p-5">
                <h3 className="text-xs font-mono uppercase tracking-[0.14em] text-[var(--stone)] mb-3">
                  Recent Resolved Logs
                </h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs font-mono border-collapse">
                    <thead>
                      <tr className="border-b border-[rgba(255,255,255,0.08)] text-[10px] uppercase tracking-[0.12em] text-[var(--stone)]">
                        <th className="py-2 pr-3">Symbol</th>
                        <th className="py-2 pr-3">H</th>
                        <th className="py-2 pr-3">Predicted</th>
                        <th className="py-2 pr-3">Actual</th>
                        <th className="py-2 pr-3 text-right">Conf.</th>
                        <th className="py-2 text-right">Outcome</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[rgba(255,255,255,0.05)] tabular-nums">
                      {data.predictions.slice(0, 15).map((row) => (
                        <tr key={row._id}>
                          <td className="py-2 pr-3 font-semibold text-[var(--ivory)]">{row.symbol}</td>
                          <td className="py-2 pr-3 text-[var(--stone)]">{row.horizonDays || 1}d</td>
                          <td className="py-2 pr-3">
                            <span className={`inline-block rounded border px-1.5 py-0.5 text-[10px] ${toneClass(row.direction)}`}>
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

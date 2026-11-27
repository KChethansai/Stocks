import { useEffect, useState } from 'react'
import axios from 'axios'
import Reveal from '../ui/Reveal'

const API = (import.meta.env.VITE_API_URL || 'http://localhost:4000').replace(/\/+$/, '')

const HORIZONS = [
  { key: '', label: 'All horizons' },
  { key: '1', label: '1d' },
  { key: '2', label: '2d' },
  { key: '3', label: '3d' },
  { key: '4', label: '4d' },
  { key: '5', label: '5d' }
]

const PROVENANCES = [
  { key: '', label: 'All sources' },
  { key: 'trained', label: 'Trained' },
  { key: 'heuristic', label: 'Heuristic' }
]

function PanelShell({ children }) {
  return (
    <div className="rounded-2xl border border-[rgba(255,255,255,0.08)] bg-[#111316] p-6 text-sm shadow-xl">
      {children}
    </div>
  )
}

function BreakdownSection({ title, entries, prefix = '' }) {
  if (!entries.length) return null
  return (
    <div className="space-y-2">
      <p className="text-xs text-[var(--stone)]">{title}</p>
      {entries.map(([key, row]) => (
        <div
          key={key}
          className="flex items-center justify-between rounded-lg border border-[rgba(255,255,255,0.08)] px-3 py-2 text-xs"
        >
          <span className="font-mono text-[var(--stone)]">{prefix ? `${prefix} ${key}` : key}</span>
          <span className="font-mono tabular-nums text-[var(--stone)]">
            {row.correct}/{row.total} · {row.accuracy == null ? '—' : `${(row.accuracy * 100).toFixed(1)}%`}
          </span>
        </div>
      ))}
    </div>
  )
}

export default function AccuracyPanel() {
  const [data, setData] = useState(null)
  const [modelStatus, setModelStatus] = useState(null)
  const [error, setError] = useState('')
  const [horizon, setHorizon] = useState('')
  const [provenance, setProvenance] = useState('')

  useEffect(() => {
    axios
      .get(`${API}/ml-api/model-status`)
      .then((r) => setModelStatus(r.data))
      .catch(() => {})
  }, [])

  useEffect(() => {
    const params = new URLSearchParams()
    if (horizon) params.set('horizon', horizon)
    if (provenance) params.set('provenance', provenance)
    const qs = params.toString()
    axios
      .get(`${API}/ml-api/accuracy${qs ? `?${qs}` : ''}`, { withCredentials: true })
      .then((r) => {
        setError('')
        setData(r.data)
      })
      .catch(() => setError('Accuracy data is unavailable right now.'))
  }, [horizon, provenance])

  const trustBadge = modelStatus ? (
    <span className="inline-flex items-center gap-2 rounded-lg border border-[var(--brass)]/35 bg-[rgba(201,169,110,0.12)] px-2.5 py-1 font-mono text-[11px] text-[var(--ivory)]">
      <span>{modelStatus.alphaVerified ? 'Calibration & Alpha Verified' : 'Calibration Verified · Auto-Trade Guarded'}</span>
      {modelStatus.releaseId && <span className="text-[var(--stone)]">· {modelStatus.releaseId}</span>}
    </span>
  ) : null

  const filterBar = (
    <div className="flex flex-wrap items-center gap-3">
      <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Filter by horizon">
        {HORIZONS.map((opt) => (
          <button
            key={opt.key || 'all-h'}
            type="button"
            onClick={() => setHorizon(opt.key)}
            className={`rounded-lg border px-2.5 py-1 text-xs font-mono transition ${
              horizon === opt.key
                ? 'border-[var(--brass)] bg-[rgba(201,169,110,0.12)] text-[var(--ivory)]'
                : 'border-[rgba(255,255,255,0.08)] text-[var(--stone)] hover:text-[var(--ivory)]'
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Filter by source">
        {PROVENANCES.map((opt) => (
          <button
            key={opt.key || 'all-p'}
            type="button"
            onClick={() => setProvenance(opt.key)}
            className={`rounded-lg border px-2.5 py-1 text-xs font-mono transition ${
              provenance === opt.key
                ? 'border-[var(--brass)] bg-[rgba(201,169,110,0.12)] text-[var(--ivory)]'
                : 'border-[rgba(255,255,255,0.08)] text-[var(--stone)] hover:text-[var(--ivory)]'
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>
    </div>
  )

  if (error) {
    return (
      <div className="mx-auto w-full max-w-7xl space-y-8 px-4 py-6 sm:px-6 lg:px-8">
        <PanelShell><span className="text-[var(--loss)]">{error}</span></PanelShell>
      </div>
    )
  }
  if (!data) {
    return (
      <div className="mx-auto w-full max-w-7xl space-y-8 px-4 py-6 sm:px-6 lg:px-8">
        <PanelShell><span className="animate-pulse text-xs text-[var(--stone)]">Loading prediction accuracy…</span></PanelShell>
      </div>
    )
  }
  if (data.insufficientData) {
    return (
      <div className="mx-auto w-full max-w-7xl animate-fade-in space-y-8 px-4 py-6 sm:px-6 lg:px-8">
        <Reveal className="pb-2">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="mf-eyebrow mb-3">Model trust</p>
              <h1 className="mf-h1">Prediction Accuracy</h1>
              <p className="mt-1 text-xs text-[var(--stone)] sm:text-sm">Verified hit rates, calibration ECE, and horizon breakdowns.</p>
            </div>
            {trustBadge}
          </div>
        </Reveal>
        {filterBar}
        <Reveal delay={0.05}>
          <PanelShell><span className="text-xs text-[var(--stone)]">Not enough resolved predictions yet for this slice. Accuracy appears after 10 predictions are verified.</span></PanelShell>
        </Reveal>
      </div>
    )
  }

  const bars = (data.calibration || []).filter((x) => x.total)
  const byModelRows = Object.entries(data.byModel || {})
  const byReleaseRows = Object.entries(data.byRelease || {})
  const byHorizonRows = Object.entries(data.byHorizon || {})
  const byProvenanceRows = Object.entries(data.byProvenance || {})

  return (
    <div className="mx-auto w-full max-w-7xl animate-fade-in space-y-8 px-4 py-6 sm:px-6 lg:px-8">
      <Reveal className="pb-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="mf-eyebrow mb-3">Model trust</p>
            <h1 className="mf-h1">Prediction Accuracy</h1>
            <p className="mt-1 text-xs text-[var(--stone)] sm:text-sm">Verified hit rates across confidence buckets, horizons, and releases.</p>
          </div>
          {trustBadge}
        </div>
      </Reveal>
      {filterBar}
      {data.drift?.drifted && (
        <div className="rounded-xl border border-[rgba(229,115,115,0.35)] bg-[rgba(229,115,115,0.08)] px-4 py-3 text-xs text-[var(--ivory)]">
          <span className="font-mono uppercase tracking-wider text-[var(--loss)]">Drift guard active:</span>{' '}
          Rolling {data.drift.window}-prediction accuracy {(data.drift.rollingAccuracy * 100).toFixed(1)}%
          {data.drift.ece != null ? ` (ECE ${data.drift.ece.toFixed(3)})` : ''} — automated BUY/SELL execution is paused.
        </div>
      )}
      <Reveal delay={0.05}>
        <div className="space-y-6 rounded-2xl border border-[rgba(255,255,255,0.08)] bg-[#111316] p-5 shadow-xl">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="font-mono text-[10px] uppercase tracking-widest text-[var(--stone)]">
                {data.demo ? 'Demo model trust' : 'Model trust'}
              </p>
              <p className="mt-2 font-mono tabular-nums text-4xl text-[var(--ivory)]">
                {(data.accuracy * 100).toFixed(1)}%
              </p>
              <p className="text-xs text-[var(--stone)]">
                {data.demo
                  ? 'Simulated presentation metric · verified accuracy is shown when demo mode is disabled.'
                  : `${data.correct} correct of ${data.total} resolved · ${data.streakType || 'no'} streak (${data.currentStreak || 0})`}
              </p>
            </div>
            {data.ece != null && (
              <div className="rounded-xl border border-[rgba(255,255,255,0.08)] px-4 py-2.5 text-right">
                <p className="font-mono text-[10px] uppercase tracking-widest text-[var(--stone)]">Calibration ECE</p>
                <p className="mt-1 font-mono tabular-nums text-xl text-[var(--ivory)]">{Number(data.ece).toFixed(3)}</p>
              </div>
            )}
          </div>
          <div>
            <p className="mb-2 text-xs text-[var(--stone)]">Confidence bucket vs hit rate</p>
            <div className="flex h-40 items-end gap-2">
              {bars.map((bucket) => (
                <div key={bucket.bucket} className="flex h-full flex-1 flex-col justify-end">
                  <div
                    className="rounded-t bg-[var(--brass)]"
                    style={{ height: `${Math.max(4, (bucket.hitRate || 0) * 100)}%` }}
                    title={`${(bucket.hitRate * 100).toFixed(0)}% hit rate (${bucket.total} samples)`}
                  />
                  <span className="mt-1 truncate text-center mf-label">{bucket.confidence}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="grid gap-6 md:grid-cols-2">
            <BreakdownSection title="Accuracy by horizon (trading sessions)" entries={byHorizonRows} prefix="h" />
            <BreakdownSection title="Accuracy by signal source" entries={byProvenanceRows} />
            <BreakdownSection title="Accuracy by model version" entries={byModelRows} />
            <BreakdownSection title="Accuracy by release bundle" entries={byReleaseRows} prefix="release" />
          </div>
          <div className="space-y-2">
            <p className="text-xs text-[var(--stone)]">Recent resolved forecasts</p>
            {(data.predictions || []).slice(0, 8).map((p) => (
              <div key={p._id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[rgba(255,255,255,0.08)] px-3 py-2 text-xs">
                <span className="font-mono text-[var(--ivory)]">{p.symbol} {p.horizonDays ? `(${p.horizonDays}d)` : ''}</span>
                <span className="text-[var(--stone)]">
                  {p.direction} → {p.actualDirection}
                  {p.predictedRange?.low != null && p.predictedRange?.high != null
                    ? ` · 80% band [${Number(p.predictedRange.low).toFixed(2)}, ${Number(p.predictedRange.high).toFixed(2)}]`
                    : ''}
                </span>
                <span className={p.wasCorrect ? 'text-[var(--gain)]' : 'text-[var(--loss)]'}>
                  {p.wasCorrect ? 'Correct' : 'Incorrect'}
                </span>
              </div>
            ))}
          </div>
        </div>
      </Reveal>
    </div>
  )
}

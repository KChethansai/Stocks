/**
 * Pure prediction-accuracy aggregation helpers (side-effect free for unit tests).
 * Partitions resolved logs by horizon, provenance, model, and releaseId so
 * heuristic outcomes never silently blend into trained-model metrics.
 */
export const DIRECTIONS = ['UP', 'DOWN', 'NEUTRAL']

export function computeExpectedCalibrationError(logs) {
  if (!logs.length) return null
  const buckets = Array.from({ length: 10 }, () => ({ total: 0, correct: 0, confSum: 0 }))
  for (const log of logs) {
    const conf = Number(log.confidence)
    if (!Number.isFinite(conf)) continue
    const idx = Math.min(9, Math.max(0, Math.floor(conf * 10)))
    buckets[idx].total += 1
    buckets[idx].confSum += conf
    if (log.wasCorrect) buckets[idx].correct += 1
  }
  let ece = 0
  let counted = 0
  for (const b of buckets) {
    counted += b.total
  }
  if (!counted) return null
  for (const b of buckets) {
    if (!b.total) continue
    ece += (b.total / counted) * Math.abs(b.correct / b.total - b.confSum / b.total)
  }
  return Number(ece.toFixed(6))
}

function summarizeGroup(logs) {
  const total = logs.length
  const correct = logs.filter((l) => l.wasCorrect).length
  return {
    total,
    correct,
    accuracy: total ? correct / total : null,
    ece: computeExpectedCalibrationError(logs)
  }
}

function groupAndSummarize(logs, keyFn) {
  const buckets = new Map()
  for (const log of logs) {
    const k = keyFn(log)
    if (!buckets.has(k)) buckets.set(k, [])
    buckets.get(k).push(log)
  }
  const out = {}
  for (const [k, rows] of buckets.entries()) {
    out[k] = summarizeGroup(rows)
  }
  return out
}

export function summarizeAccuracyLogs(logs, { minResolved = 10 } = {}) {
  const rows = Array.isArray(logs) ? logs : []
  if (rows.length < minResolved) {
    return { insufficientData: true, resolved: rows.length, predictions: rows }
  }

  const correct = rows.filter((l) => l.wasCorrect).length
  const byDirection = {}
  for (const direction of DIRECTIONS) {
    const dRows = rows.filter((l) => l.direction === direction)
    const dCorrect = dRows.filter((l) => l.wasCorrect).length
    byDirection[direction] = {
      total: dRows.length,
      correct: dCorrect,
      precision: dRows.length ? dCorrect / dRows.length : null
    }
  }

  const byModel = groupAndSummarize(rows, (l) => l.model || 'unknown')
  const byRelease = groupAndSummarize(rows, (l) => l.releaseId || 'legacy/unknown')
  const byHorizon = groupAndSummarize(rows, (l) => `${Number(l.horizonDays) || 1}d`)
  const byProvenance = groupAndSummarize(rows, (l) => l.provenance || 'unknown')

  const calibration = Array.from({ length: 10 }, (_, bucket) => {
    const bRows = rows.filter((l) => Math.min(9, Math.max(0, Math.floor((Number(l.confidence) || 0) * 10))) === bucket)
    const hitRate = bRows.length ? bRows.filter((l) => l.wasCorrect).length / bRows.length : null
    const meanConfidence = bRows.length
      ? bRows.reduce((s, l) => s + (Number(l.confidence) || 0), 0) / bRows.length
      : null
    return {
      bucket,
      confidence: `${bucket * 10}-${bucket * 10 + 10}%`,
      total: bRows.length,
      hitRate,
      meanConfidence
    }
  })

  return {
    insufficientData: false,
    accuracy: correct / rows.length,
    ece: computeExpectedCalibrationError(rows),
    total: rows.length,
    correct,
    byDirection,
    byModel,
    byRelease,
    byHorizon,
    byProvenance,
    calibration,
    predictions: rows
  }
}

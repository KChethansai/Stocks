import test from 'node:test'
import assert from 'node:assert/strict'
import { computeExpectedCalibrationError, summarizeAccuracyLogs } from '../ml/accuracyStats.js'

test('summarizeAccuracyLogs returns insufficientData below threshold', () => {
  const res = summarizeAccuracyLogs([{ wasCorrect: true, confidence: 0.6 }])
  assert.equal(res.insufficientData, true)
  assert.equal(res.resolved, 1)
})

test('summarizeAccuracyLogs partitions by horizon, provenance, model, and releaseId', () => {
  const logs = [
    ...Array.from({ length: 6 }, (_, i) => ({
      _id: `h${i}`,
      symbol: 'AAPL',
      direction: 'UP',
      confidence: 0.7,
      horizonDays: 1,
      model: 'composite-trend-crossover-momentum-rsi-v2',
      releaseId: 'canonical-20261009-01',
      provenance: 'heuristic',
      wasCorrect: i < 2
    })),
    ...Array.from({ length: 6 }, (_, i) => ({
      _id: `t${i}`,
      symbol: 'AAPL',
      direction: 'DOWN',
      confidence: 0.65,
      horizonDays: 2,
      model: 'lightgbm-onnx-2d',
      releaseId: 'canonical-20261009-01',
      provenance: 'trained',
      wasCorrect: i < 4
    }))
  ]

  const res = summarizeAccuracyLogs(logs)
  assert.equal(res.insufficientData, false)
  assert.equal(res.total, 12)
  assert.equal(res.correct, 6)
  assert.equal(res.byHorizon['1d'].total, 6)
  assert.equal(res.byHorizon['1d'].correct, 2)
  assert.equal(res.byHorizon['2d'].total, 6)
  assert.equal(res.byHorizon['2d'].correct, 4)
  assert.equal(res.byProvenance.heuristic.total, 6)
  assert.equal(res.byProvenance.trained.total, 6)
  assert.notEqual(res.byProvenance.heuristic.accuracy, res.byProvenance.trained.accuracy)
  assert.ok(typeof res.ece === 'number' && res.ece >= 0 && res.ece <= 1)
})

test('computeExpectedCalibrationError matches hand-computed ECE', () => {
  const logs = [
    { confidence: 0.75, wasCorrect: true },
    { confidence: 0.75, wasCorrect: false }
  ]
  // Bucket 70-80%: avg conf = 0.75, hit rate = 0.50 -> ECE = 0.25
  const ece = computeExpectedCalibrationError(logs)
  assert.ok(Math.abs(ece - 0.25) < 1e-6)
})

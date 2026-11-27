/**
 * V3 JS<->Python parity guard. No DB, no network.
 *   node ml/parityCheckV3.js
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { computeV3Row, V3_COLUMNS, V3_MIN_CANDLES } from './featuresV3.js'
import {
  assembleV3Row,
  applyTemperatureToProbs,
  applyLogitCalibration,
  computeSignalStrength,
  quantilesToPriceBand
} from './trainedPredictorV3.js'

const dir = path.dirname(fileURLToPath(import.meta.url))
const fixture = JSON.parse(readFileSync(path.join(dir, 'python', 'fixtures', 'v3_parity.json'), 'utf8'))

assert.deepEqual(V3_COLUMNS, fixture.columns)

for (const [name, kase] of Object.entries(fixture.cases)) {
  if (!kase.inputs) continue
  const got = computeV3Row({
    o: kase.inputs.o,
    h: kase.inputs.h,
    l: kase.inputs.l,
    c: kase.inputs.c,
    v: kase.inputs.v,
    spy: kase.inputs.spy,
    peers: kase.inputs.peers,
    tsUtcMs: kase.inputs.ts_utc_ms
  })
  for (const col of V3_COLUMNS) {
    const want = kase.expected[col]
    assert.ok(Math.abs(got[col] - want) < 1e-9, `${name}.${col}: js=${got[col]} py=${want}`)
  }
  console.log(`  ok  ${name} (${V3_COLUMNS.length}/${V3_COLUMNS.length} columns)`)
}

// Gappy alignment test
{
  const g = fixture.cases.gap_ffill
  assert.ok(g)
  const candles = g.candles.t.map((t, i) => ({
    timestamp: new Date(t),
    open: g.candles.o[i],
    high: g.candles.h[i],
    low: g.candles.l[i],
    close: g.candles.c[i],
    volume: g.candles.v[i]
  }))
  const spy = g.spy_gappy.t.map((t, i) => ({ timestamp: new Date(t), close: g.spy_gappy.c[i] }))
  const peers = g.peers_gappy.map((p) => p.t.map((t, i) => ({ timestamp: new Date(t), close: p.c[i] })))
  const row = assembleV3Row(candles, spy, peers)
  assert.equal(row.vector.length, V3_COLUMNS.length)
  for (let i = 0; i < V3_COLUMNS.length; i += 1) {
    const col = V3_COLUMNS[i]
    assert.ok(
      Math.abs(row.vector[i] - g.expected[col]) < 1e-6,
      `gap_ffill.${col}: js=${row.vector[i]} py=${g.expected[col]}`
    )
  }
  console.log(`  ok  gap_ffill serving alignment (${V3_COLUMNS.length}/${V3_COLUMNS.length} columns)`)
}

// Guard tests
assert.throws(() => computeV3Row({ o: [1], h: [1], l: [1], c: [1], v: [1], spy: [1], peers: [[1]], tsUtcMs: 0 }))
assert.equal(V3_MIN_CANDLES, 65)

// Temperature scaling + quantile price band monotonicity
{
  const scaled = applyTemperatureToProbs([0.2, 0.1, 0.7], 2.0)
  const sum = scaled.reduce((a, b) => a + b, 0)
  assert.ok(Math.abs(sum - 1) < 1e-9)
  assert.ok(scaled[2] < 0.7 && scaled[2] > scaled[0])

  // Even crossed raw quantile predictions must enforce low <= predictedPrice <= high
  const band = quantilesToPriceBand({
    lastClose: 100,
    vol20: 0.02,
    horizon: 2,
    q10: 0.5,
    q50: -0.2,
    q90: 0.1,
    conformalQ: 0.25
  })
  assert.ok(band.predictedRange.low <= band.predictedPrice)
  assert.ok(band.predictedPrice <= band.predictedRange.high)

  // Logit calibration fixture parity vs Python apply_logit_calibration
  if (fixture.logit_calibration_probe) {
    const lp = fixture.logit_calibration_probe
    const got = applyLogitCalibration(lp.probs, lp.temperature, lp.logit_bias)
    for (let i = 0; i < got.length; i += 1) {
      assert.ok(
        Math.abs(got[i] - lp.expected[i]) < 1e-9,
        `logit_calibration_probe[${i}]: js=${got[i]} py=${lp.expected[i]}`
      )
    }
  }
  const sStrong = computeSignalStrength([0.1, 0.1, 0.8])
  assert.equal(sStrong.tier, 'ACTIONABLE')
  const sAbstain = computeSignalStrength([0.45, 0.08, 0.47])
  assert.equal(sAbstain.tier, 'ABSTAIN')
  console.log('  ok  temperature + logit-bias calibration + quantile monotonicity')
}

console.log('\nV3 JS<->Python parity: all checks passed\n')

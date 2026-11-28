/**
 * Verify V3 ONNX classifier + quantile regressors + temperature/conformal math
 * in Node (`onnxruntime-node`) against Python fixture outputs.
 *   node ml/verifyExperimentV3.js [v3-exp-dir]
 */
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { applyLogitCalibration, quantilesToPriceBand, computeSignalStrength } from './trainedPredictorV3.js'

const dir = path.dirname(fileURLToPath(import.meta.url))
const expRoot = path.join(dir, 'experiments')
const arg = process.argv[2]
const candidates = existsSync(expRoot)
  ? readdirSync(expRoot).filter((d) => d.startsWith('v3-') && existsSync(path.join(expRoot, d, 'onnx'))).sort().reverse()
  : []
const expDir = arg ? path.resolve(arg) : path.join(expRoot, candidates[0] || '')
const onnxDir = path.join(expDir, 'onnx')
assert.ok(existsSync(onnxDir), `No V3 onnx dir found at ${onnxDir}`)

const { Tensor, InferenceSession } = await import('onnxruntime-node')
const labels = ['DOWN', 'NEUTRAL', 'UP']

for (const h of [1, 2, 3, 4, 5]) {
  const fxPath = path.join(onnxDir, `fixture-v3-${h}d.json`)
  if (!existsSync(fxPath)) continue
  const fx = JSON.parse(readFileSync(fxPath, 'utf8'))
  const input = new Float32Array(fx.feature_vector)
  const tensor = new Tensor('float32', input, [1, input.length])

  // 1. Classifier ONNX + temperature scaling parity
  const clsSess = await InferenceSession.create(path.join(onnxDir, `predictor-v3-${h}d.onnx`))
  const clsRes = await clsSess.run({ [clsSess.inputNames[0]]: tensor })
  const probName = clsSess.outputNames.find((n) => /prob/i.test(n)) || clsSess.outputNames.at(-1)
  const rawProbs = Array.from(clsRes[probName].data)
  assert.equal(rawProbs.length, 3)

  for (let i = 0; i < 3; i += 1) {
    assert.ok(Math.abs(rawProbs[i] - fx.raw_probs[i]) < 1e-5, `h=${h} raw_prob[${i}] drift`)
  }
  const calProbs = applyLogitCalibration(rawProbs, fx.temperature, fx.logit_bias || [0, 0, 0])
  for (let i = 0; i < 3; i += 1) {
    assert.ok(Math.abs(calProbs[i] - fx.calibrated_probs[i]) < 1e-5, `h=${h} cal_prob[${i}] drift`)
  }
  const gotDir = labels[calProbs.indexOf(Math.max(...calProbs))]
  assert.equal(gotDir, fx.expected_direction, `h=${h} direction mismatch`)
  const sig = computeSignalStrength(calProbs)
  assert.ok(['ACTIONABLE', 'WEAK', 'ABSTAIN'].includes(sig.tier))

  // 2. Quantile ONNX parity + conformal price band
  const qVals = []
  for (const [qi, qName] of ['q10', 'q50', 'q90'].entries()) {
    const qSess = await InferenceSession.create(path.join(onnxDir, `quantile-v3-${h}d-${qName}.onnx`))
    const qRes = await qSess.run({ [qSess.inputNames[0]]: tensor })
    const val = Number(qRes[qSess.outputNames[0]].data[0])
    assert.ok(Math.abs(val - fx.quantiles_z[qi]) < 1e-4, `h=${h} ${qName} drift`)
    qVals.push(val)
  }
  const band = quantilesToPriceBand({
    lastClose: fx.last_close,
    vol20: fx.vol_20,
    horizon: h,
    q10: qVals[0],
    q50: qVals[1],
    q90: qVals[2],
    conformalQ: fx.conformal_q
  })
  assert.ok(band.predictedRange.low <= band.predictedPrice && band.predictedPrice <= band.predictedRange.high)
  console.log(`  ok  h=${h} ONNX cls+quantiles+temp parity (dir=${gotDir}, band=${band.predictedRange.low}..${band.predictedRange.high})`)
}

console.log('\nverifyExperimentV3: all horizons verified in onnxruntime-node\n')

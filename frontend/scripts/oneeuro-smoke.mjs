// Pure-node smoke test for the One Euro filter (lib/oneEuro.js) that smooths the face-mesh
// overlay. Verifies the math, not the look: jitter is reduced, the minCutoff knob trades
// smoothness for responsiveness, and forward prediction cancels tracking lag on motion.
// Run:  node frontend/scripts/oneeuro-smoke.mjs

import { OneEuroVec, makeLandmarkSmoother } from '../src/lib/oneEuro.js'

let failures = 0
const check = (name, cond, detail) => {
  if (!cond) failures++
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`)
}

const DT = 1 / 30 // 30 fps detection cadence
const std = (a) => {
  const m = a.reduce((s, v) => s + v, 0) / a.length
  return Math.sqrt(a.reduce((s, v) => s + (v - m) * (v - m), 0) / a.length)
}
// Deterministic pseudo-noise so the test is reproducible (no Math.random).
function lcg(seed) {
  let s = seed >>> 0
  return () => ((s = (1664525 * s + 1013904223) >>> 0) / 4294967296 - 0.5)
}

// 1) Guards: first call (and dt<=0) returns the input unchanged.
{
  const f = new OneEuroVec(1, { minCutoff: 1, beta: 0 })
  const first = f.filter([0.7], DT)[0]
  check('first call returns input unchanged', Math.abs(first - 0.7) < 1e-6, `got ${first}`)
  const f2 = new OneEuroVec(1, { minCutoff: 1, beta: 0 })
  f2.filter([0.2], DT)
  const zeroDt = f2.filter([0.9], 0)[0]
  check('dt<=0 returns input unchanged', Math.abs(zeroDt - 0.9) < 1e-6, `got ${zeroDt}`)
}

// 2) Constant input -> output stays at the constant (no drift).
{
  const f = new OneEuroVec(1, { minCutoff: 1.5, beta: 0 })
  let out = 0
  for (let k = 0; k < 50; k++) out = f.filter([0.42], DT)[0]
  check('constant input -> constant output', Math.abs(out - 0.42) < 1e-5, `got ${out.toFixed(6)}`)
}

// 3) Noisy constant -> output jitter is much lower than input jitter.
{
  const rng = lcg(12345)
  const f = new OneEuroVec(1, { minCutoff: 1.5, beta: 0 })
  const inp = []
  const outp = []
  for (let k = 0; k < 400; k++) {
    const x = 0.5 + 0.05 * rng()
    inp.push(x)
    outp.push(f.filter([x], DT)[0])
  }
  const si = std(inp.slice(50))
  const so = std(outp.slice(50))
  check('smoothing reduces jitter (output std < 0.6x input)', so < 0.6 * si, `in=${si.toFixed(4)} out=${so.toFixed(4)}`)
}

// 4) minCutoff knob: higher cutoff = less smoothing (output closer to the noisy input).
{
  const mk = (mc) => {
    const rng = lcg(999) // same noise sequence for both
    const f = new OneEuroVec(1, { minCutoff: mc, beta: 0 })
    const o = []
    for (let k = 0; k < 400; k++) o.push(f.filter([0.5 + 0.05 * rng()], DT)[0])
    return std(o.slice(50))
  }
  const sLow = mk(1.0)
  const sHigh = mk(8.0)
  check('higher minCutoff -> less smoothing', sHigh > sLow, `std@1.0=${sLow.toFixed(4)} std@8.0=${sHigh.toFixed(4)}`)
}

// 5) Ramp (steady motion): output lags behind, and forward prediction reduces that lag.
{
  const V = 1.0 // normalized units / second
  const ramp = (predictMs) => {
    const sm = makeLandmarkSmoother(1, { minCutoff: 1.5, beta: 2.0, dCutoff: 1.0, predictMs })
    let err = 0
    let nstep = 0
    for (let k = 0; k < 200; k++) {
      const tMs = k * DT * 1000
      const x = V * (tMs / 1000)
      const out = sm.filter([{ x, y: 0, z: 0 }], tMs)[0]
      if (k >= 150) {
        err += x - out.x // positive = output trails the true position
        nstep++
      }
    }
    return err / nstep
  }
  const lagNo = ramp(0)
  const lagPredict = ramp(25)
  check('without prediction the overlay trails the motion', lagNo > 0, `lag=${lagNo.toFixed(5)}`)
  check(
    'prediction cancels most of the tracking lag',
    Math.abs(lagPredict) < Math.abs(lagNo),
    `noPredict=${lagNo.toFixed(5)} predict=${lagPredict.toFixed(5)}`,
  )
}

// 6) Landmark smoother housekeeping: output length tracks input, reset re-seeds.
{
  const sm = makeLandmarkSmoother(478, { minCutoff: 1.5, beta: 3.0, predictMs: 20 })
  const lms = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5, z: 0 }))
  const o1 = sm.filter(lms, 0)
  check('smoother output length matches input', o1.length === 478)
  check('first smoothed frame ~= input (seeded)', Math.abs(o1[0].x - 0.5) < 1e-6)
  sm.reset()
  const o2 = sm.filter(lms, 1000)
  check('reset re-seeds cleanly', Math.abs(o2[0].x - 0.5) < 1e-6)
}

console.log(`\n${failures === 0 ? 'ALL CHECKS PASSED' : failures + ' CHECK(S) FAILED'}`)
process.exit(failures === 0 ? 0 : 1)

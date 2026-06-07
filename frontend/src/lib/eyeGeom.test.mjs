// Standalone proof for pure eye-geometry helpers (no test framework in this repo).
// Run:  node src/lib/eyeGeom.test.mjs
import { interOcular, RIGHT_IRIS, LEFT_IRIS } from './eyeGeom.js'

let failures = 0
const ok = (name, cond, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'} — ${name}${detail ? `  (${detail})` : ''}`)
  if (!cond) failures++
}
const near = (a, b, eps = 1e-9) => Math.abs(a - b) < eps

// Build a 478-landmark array, all at center, with specific indices overridden.
function mkLandmarks(overrides) {
  const arr = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5 }))
  for (const [i, p] of Object.entries(overrides)) arr[Number(i)] = p
  return arr
}

// Iris indices are MediaPipe's 468 (right) / 473 (left) — per DETECTION-DESIGN.md.
ok('iris index constants', RIGHT_IRIS === 468 && LEFT_IRIS === 473, `${RIGHT_IRIS}/${LEFT_IRIS}`)

// Horizontal separation of 0.2 → distance 0.2.
const horiz = interOcular(mkLandmarks({ 468: { x: 0.4, y: 0.5 }, 473: { x: 0.6, y: 0.5 } }))
ok('horizontal iris distance = 0.2', near(horiz, 0.2), `got ${horiz}`)

// 3-4-5 triangle: dx=0.3, dy=0.4 → distance 0.5 (uses x,y only, ignores z).
const diag = interOcular(mkLandmarks({ 468: { x: 0.3, y: 0.3, z: 9 }, 473: { x: 0.6, y: 0.7, z: -9 } }))
ok('diagonal iris distance = 0.5 (z ignored)', near(diag, 0.5), `got ${diag}`)

// Scale robustness: a closer face (irises farther apart in frame) yields a larger value.
const far = interOcular(mkLandmarks({ 468: { x: 0.47, y: 0.5 }, 473: { x: 0.53, y: 0.5 } })) // 0.06
const close = interOcular(mkLandmarks({ 468: { x: 0.35, y: 0.5 }, 473: { x: 0.65, y: 0.5 } })) // 0.30
ok('closer face → larger interOcular', close > far, `far=${far} close=${close}`)

// Degenerate inputs return 0 (consumers compare growth, so a numeric 0 is safe).
ok('null landmarks → 0', interOcular(null) === 0)
ok('too-short array → 0', interOcular([{ x: 0, y: 0 }]) === 0)
ok('missing iris point → 0', interOcular(mkLandmarks({ 468: undefined })) === 0)

console.log(failures === 0 ? '\nAll eyeGeom checks passed.' : `\n${failures} check(s) FAILED.`)
process.exit(failures === 0 ? 0 : 1)

// Standalone proof for capture quality-control metrics (no test framework in this repo).
// Run:  node src/lib/captureQc.test.mjs
//
// These pure functions gate auto-capture: a blurry, glary, or badly-exposed frame must NOT
// be auto-captured. They run on an ImageData-like { data:Uint8ClampedArray(RGBA), width, height }.
import { varianceOfLaplacian, glareFraction, exposure, captureQuality } from './captureQc.js'

let failures = 0
const ok = (name, cond, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'} — ${name}${detail ? `  (${detail})` : ''}`)
  if (!cond) failures++
}

// Build an ImageData-like object; fn(x,y) -> [r,g,b] (alpha forced 255).
function mkImage(w, h, fn) {
  const data = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b] = fn(x, y)
      const o = (y * w + x) * 4
      data[o] = r; data[o + 1] = g; data[o + 2] = b; data[o + 3] = 255
    }
  }
  return { data, width: w, height: h }
}

const W = 32, H = 32
const flat = mkImage(W, H, () => [128, 128, 128])
const checker = mkImage(W, H, (x, y) => ((x + y) % 2 ? [255, 255, 255] : [0, 0, 0]))
const allWhite = mkImage(W, H, () => [255, 255, 255])
const allBlack = mkImage(W, H, () => [0, 0, 0])
const redSaturated = mkImage(W, H, () => [255, 0, 0]) // bright but NOT glare (not white)

// 1. Blur: a flat field has ~0 Laplacian variance; a sharp checkerboard has a large one.
const vFlat = varianceOfLaplacian(flat)
const vSharp = varianceOfLaplacian(checker)
ok('flat image has near-zero Laplacian variance', vFlat < 1, `vFlat=${vFlat}`)
ok('sharp checkerboard >> flat', vSharp > vFlat * 100, `vSharp=${vSharp} vFlat=${vFlat}`)

// 2. Glare: all-white is ~all glare; flat gray is none; a saturated red is NOT glare (specular = white).
ok('all-white → glareFraction ≈ 1', glareFraction(allWhite) > 0.99, `${glareFraction(allWhite)}`)
ok('mid-gray → glareFraction ≈ 0', glareFraction(flat) < 0.01, `${glareFraction(flat)}`)
ok('saturated red is not counted as glare', glareFraction(redSaturated) < 0.01, `${glareFraction(redSaturated)}`)

// 3. Exposure: black clips low, white clips high; mid-gray is well-exposed.
const exBlack = exposure(allBlack)
const exWhite = exposure(allWhite)
const exGray = exposure(flat)
ok('all-black: meanLum ≈ 0, clipLow ≈ 1', exBlack.meanLum < 2 && exBlack.clipLow > 0.99, JSON.stringify(exBlack))
ok('all-white: meanLum ≈ 255, clipHigh ≈ 1', exWhite.meanLum > 253 && exWhite.clipHigh > 0.99, JSON.stringify(exWhite))
ok('mid-gray: no clipping', exGray.clipLow < 0.01 && exGray.clipHigh < 0.01, JSON.stringify(exGray))

// 4. captureQuality bundles the three + a boolean verdict against thresholds.
const q = captureQuality(checker)
ok('captureQuality returns blur/glareFrac/meanLum fields',
  typeof q.blur === 'number' && typeof q.glareFrac === 'number' && typeof q.meanLum === 'number',
  JSON.stringify(q))
const blurry = captureQuality(flat, { minBlur: 50, maxGlare: 0.08, lumRange: [25, 230] })
ok('flat frame fails the QC verdict (too blurry)', blurry.ok === false, JSON.stringify(blurry))

console.log(failures === 0 ? '\nAll captureQc checks passed.' : `\n${failures} check(s) FAILED.`)
process.exit(failures === 0 ? 0 : 1)

// Pure-node smoke test for the Stage-2 conjunctiva detector.
//
// Builds synthetic ImageData-like objects ({ data: Uint8ClampedArray RGBA, width, height })
// and asserts detectConjunctivaFromImageData returns sane proposals. No DOM, no browser.
//
// Run:  node frontend/scripts/detect-smoke.mjs

import { detectConjunctivaFromImageData } from '../src/lib/detectConjunctiva.js'

let failures = 0
function check(name, cond, detail) {
  const ok = !!cond
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`)
}

// Build a W×H RGBA image. `paint(x, y)` returns [r,g,b] for each pixel.
function makeImage(width, height, paint) {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = paint(x, y)
      const i = (y * width + x) * 4
      data[i] = r
      data[i + 1] = g
      data[i + 2] = b
      data[i + 3] = 255
    }
  }
  return { data, width, height }
}

const W = 320
const H = 240

// ── Case 1: gray image with a centered red horizontal band ──────────────────
// Sclera-ish gray everywhere, a vivid red band in the vertical middle third.
const bandTop = Math.round(H * 0.4)
const bandBot = Math.round(H * 0.6)
const img1 = makeImage(W, H, (x, y) => {
  if (y >= bandTop && y < bandBot) return [200, 40, 50] // red conjunctiva band
  return [180, 180, 180] // neutral gray surround
})
const r1 = detectConjunctivaFromImageData(img1)
console.log('\nCase 1 (centered red band):', JSON.stringify(r1))
check('case1 returns a result', r1 !== null)
if (r1) {
  const cy = r1.box.y + r1.box.h / 2
  const cx = r1.box.x + r1.box.w / 2
  check('case1 box vertically centered on band', cy > 0.38 && cy < 0.62, `cy=${cy.toFixed(3)}`)
  check('case1 box horizontally centered-ish', cx > 0.25 && cx < 0.75, `cx=${cx.toFixed(3)}`)
  check('case1 box is band-shaped (wider than tall)', r1.box.w > r1.box.h, `w=${r1.box.w.toFixed(3)} h=${r1.box.h.toFixed(3)}`)
  check('case1 confidence in (0,1]', r1.confidence > 0 && r1.confidence <= 1, `conf=${r1.confidence}`)
  check('case1 box covers band height roughly', r1.box.h > 0.1 && r1.box.h < 0.6, `h=${r1.box.h.toFixed(3)}`)
}

// ── Case 2: flat gray image, no redness ─────────────────────────────────────
const img2 = makeImage(W, H, () => [170, 170, 170])
const r2 = detectConjunctivaFromImageData(img2)
console.log('\nCase 2 (flat gray, no red):', JSON.stringify(r2))
check('case2 returns null (no red tissue)', r2 === null)

// ── Case 3: realistic-ish eye — gray sclera, brown skin below, red band between ──
// Top third = pale sclera, middle band = red conjunctiva, bottom = brown/yellow skin.
// The skin is reddish-but-yellow; the detector should prefer the purer-red band, not skin.
const img3 = makeImage(W, H, (x, y) => {
  const yf = y / H
  if (yf < 0.42) return [205, 205, 200] // pale sclera (white-ish)
  if (yf < 0.56) return [195, 45, 55] // red conjunctiva band
  return [170, 120, 90] // brown skin (high R but high G/B too -> yellowish, low a*)
})
const r3 = detectConjunctivaFromImageData(img3)
console.log('\nCase 3 (sclera / red band / skin):', JSON.stringify(r3))
check('case3 returns a result', r3 !== null)
if (r3) {
  const cy = r3.box.y + r3.box.h / 2
  // The red band center is at ~0.49; must land on the band, NOT down in the skin (>0.6).
  check('case3 box lands on the red band, not the skin', cy > 0.38 && cy < 0.6, `cy=${cy.toFixed(3)}`)
  check('case3 box does not extend deep into skin', r3.box.y + r3.box.h < 0.75, `bottom=${(r3.box.y + r3.box.h).toFixed(3)}`)
  check('case3 confidence in (0,1]', r3.confidence > 0 && r3.confidence <= 1, `conf=${r3.confidence}`)
}

// ── Case 4: all-red frame (no localized blob) -> should reject or be low conf ──
const img4 = makeImage(W, H, () => [200, 40, 50])
const r4 = detectConjunctivaFromImageData(img4)
console.log('\nCase 4 (entire frame red):', JSON.stringify(r4))
check('case4 rejects whole-frame red (null or low conf)', r4 === null || r4.confidence < 0.5, r4 ? `conf=${r4.confidence}` : 'null')

// ── Case 5: contract guards ─────────────────────────────────────────────────
check('null input -> null', detectConjunctivaFromImageData(null) === null)
check('empty input -> null', detectConjunctivaFromImageData({ data: new Uint8ClampedArray(0), width: 0, height: 0 }) === null)

// ── Case 6: REGION restriction (the HIGH-bug fix) ───────────────────────────
// Whole-face-like image: a small red "eye conjunctiva" band high up (cy~0.25) and a
// larger, more saturated red "lips" blob low down (cy~0.70). Restricting the search to
// the eye region must return the eye band, NOT the lips.
const img6 = makeImage(W, H, (x, y) => {
  const yf = y / H
  const xf = x / W
  if (yf >= 0.21 && yf < 0.30 && xf >= 0.32 && xf < 0.68) return [190, 50, 58] // eye band
  if (yf >= 0.62 && yf < 0.80 && xf >= 0.26 && xf < 0.74) return [215, 30, 42] // lips (bigger/redder)
  return [185, 182, 178] // skin/gray surround
})
const eyeRegion = { x: 0.2, y: 0.12, w: 0.6, h: 0.26 } // covers only the eye band area
const r6 = detectConjunctivaFromImageData(img6, eyeRegion)
console.log('\nCase 6 (region restricted to eye band):', JSON.stringify(r6))
check('case6 returns a result inside the region', r6 !== null)
if (r6) {
  const cy = r6.box.y + r6.box.h / 2
  check('case6 box lands on the EYE band (not the lips)', cy < 0.45, `cy=${cy.toFixed(3)} (lips would be ~0.70)`)
  check('case6 box stays within the search region', r6.box.y >= 0.1 && r6.box.y + r6.box.h <= 0.42, `y=${r6.box.y.toFixed(3)} bot=${(r6.box.y + r6.box.h).toFixed(3)}`)
}
// Sanity: an unrestricted scan of the same image should NOT be pinned to the eye band
// (it sees both reds) — proving the region param is what isolates the eye.
const r6full = detectConjunctivaFromImageData(img6)
console.log('Case 6b (same image, no region):', JSON.stringify(r6full))

console.log(`\n${failures === 0 ? 'ALL CHECKS PASSED' : failures + ' CHECK(S) FAILED'}`)
process.exit(failures === 0 ? 0 : 1)

// Standalone proof for the ROI box → image-pixel mapping (no test framework in
// this repo). Run:  node src/lib/roi.test.mjs
import { roiBoxToImagePixels, containRect } from './roi.js'

let failures = 0
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  console.log(`${ok ? 'PASS' : 'FAIL'} — ${name}`)
  if (!ok) {
    console.log(`   got  ${JSON.stringify(got)}`)
    console.log(`   want ${JSON.stringify(want)}`)
    failures++
  }
}
const ok = (name, cond, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'} — ${name}${detail ? `  (${detail})` : ''}`)
  if (!cond) failures++
}

// Case A — container aspect == image aspect (the webcam landscape path): no
// letterbox, so the new mapping must equal the old naive fraction×natural
// mapping. Proves the fix does not regress the working case.
eq(
  'A: no letterbox (16:9 container, 1920x1080 image)',
  roiBoxToImagePixels({ x: 0.25, y: 0.4, w: 0.5, h: 0.2 }, 400, 225, 1920, 1080),
  [480, 432, 1440, 648],
)

// Case B — portrait image whose preview height is clamped → HORIZONTAL letterbox.
// This is the reported bug: the old code (box.x * naturalWidth) reads a
// horizontally-shifted region.
const box = { x: 0.3, y: 0.4, w: 0.2, h: 0.15 }
const fixed = roiBoxToImagePixels(box, 374, 448, 1080, 1920)
eq('B: letterboxed portrait — correct bbox', fixed, [219, 768, 540, 1056])
const oldNaiveX1 = Math.round(box.x * 1080) // 324 — what confirm() used to send
ok(
  'B: old naive mapping was wrong → fix differs (proves the bug)',
  oldNaiveX1 === 324 && fixed[0] === 219,
  `old x1=${oldNaiveX1}px, fixed x1=${fixed[0]}px (105px shift removed)`,
)

// Case C — a box dragged into the (black) letterbox margin clamps to the image edge.
const edge = roiBoxToImagePixels({ x: 0, y: 0, w: 0.1, h: 0.1 }, 374, 448, 1080, 1920)
ok('C: margin box clamps to image bounds', edge[0] === 0 && edge[1] === 0 && edge[2] >= 1 && edge[3] >= 1, JSON.stringify(edge))

// Sanity on the contain rect used above (61px horizontal letterbox, none vertical).
const r = containRect(374, 448, 1080, 1920)
ok('contain rect offsets', Math.round(r.offX) === 61 && Math.round(r.offY) === 0, `offX=${r.offX.toFixed(1)} offY=${r.offY.toFixed(1)}`)

console.log(failures === 0 ? '\nAll ROI mapping checks passed.' : `\n${failures} check(s) FAILED.`)
process.exit(failures === 0 ? 0 : 1)

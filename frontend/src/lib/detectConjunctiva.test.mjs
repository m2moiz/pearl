// Standalone proof that the conjunctiva detector also returns a soft pink-region MASK (for the
// editor overlay), not just a bounding box. Run:  node src/lib/detectConjunctiva.test.mjs
import { detectConjunctivaFromImageData } from './detectConjunctiva.js'

let failures = 0
const ok = (name, cond, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'} — ${name}${detail ? `  (${detail})` : ''}`)
  if (!cond) failures++
}

// Build an RGBA image with a strong red blob in the centre on a grey field.
const W = 64, H = 64
const data = new Uint8ClampedArray(W * H * 4)
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const o = (y * W + x) * 4
    const cx = x - W / 2, cy = y - H / 2
    const inBlob = Math.abs(cx) < 16 && Math.abs(cy) < 9 // central wide red band = conjunctiva-ish
    // gradient redness (strong centre, fading edges) so the score distribution isn't flat —
    // a uniform blob would make meanPos ≈ maxScore and the adaptive threshold reject everything.
    const k = inBlob ? Math.max(0.35, 1 - (Math.abs(cx) / 16) * 0.7 - (Math.abs(cy) / 9) * 0.5) : 0
    data[o] = inBlob ? Math.round(128 + 95 * k) : 128
    data[o + 1] = inBlob ? Math.round(128 - 80 * k) : 128
    data[o + 2] = inBlob ? Math.round(128 - 70 * k) : 128
    data[o + 3] = 255
  }
}
const res = detectConjunctivaFromImageData({ data, width: W, height: H })

ok('returns a result', !!res, JSON.stringify(res && res.box))
ok('result has a box', !!(res && res.box && res.box.w > 0))
ok('result has a mask object', !!(res && res.mask && res.mask.data && res.mask.w > 0 && res.mask.h > 0),
  res && res.mask ? `${res.mask.w}x${res.mask.h}` : 'no mask')
ok('mask has a region rect', !!(res && res.mask && res.mask.region && typeof res.mask.region.w === 'number'))

// The mask alpha should be high in the central blob and ~0 in a corner.
if (res && res.mask) {
  const { data: m, w: gw, h: gh } = res.mask
  const center = m[Math.floor(gh / 2) * gw + Math.floor(gw / 2)]
  const corner = m[0]
  ok('mask alpha high at centre', center > 0.5, `center=${center.toFixed(2)}`)
  ok('mask alpha ~0 at corner', corner < 0.1, `corner=${corner.toFixed(2)}`)
  ok('mask alpha is 0..1', m.every((v) => v >= 0 && v <= 1))
}

console.log(failures === 0 ? '\nAll detectConjunctiva mask checks passed.' : `\n${failures} check(s) FAILED.`)
process.exit(failures === 0 ? 0 : 1)

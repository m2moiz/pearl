// Proof that ellipseMask() produces a valid soft matte in the SAME shape buildMask emits
// ({data, w, h, region}), so AdjustableRoi can paint it identically. This is the synthesized
// fallback that guarantees a proposed box always carries a visible pink matte (Bug 1a).
// Run:  node src/lib/ellipseMask.test.mjs
import { ellipseMask } from './detectConjunctiva.js'

let failures = 0
const ok = (name, cond, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'} — ${name}${detail ? `  (${detail})` : ''}`)
  if (!cond) failures++
}

const box = { x: 0.2, y: 0.3, w: 0.5, h: 0.25 }
const m = ellipseMask(box)

ok('returns a mask object', !!(m && m.data && m.w > 0 && m.h > 0), m ? `${m.w}x${m.h}` : 'null')
ok('data length === w*h', m.data.length === m.w * m.h, `${m.data.length} vs ${m.w * m.h}`)
ok('region echoes the box', m.region.x === box.x && m.region.y === box.y && m.region.w === box.w && m.region.h === box.h)

// Alpha: solid at the centre, zero in the corners (outside the inscribed ellipse), all within 0..1.
const cx = Math.floor(m.h / 2) * m.w + Math.floor(m.w / 2)
const center = m.data[cx]
const corner = m.data[0]
ok('alpha solid at centre', center >= 0.99, `center=${center.toFixed(2)}`)
ok('alpha ~0 at corner', corner <= 0.01, `corner=${corner.toFixed(2)}`)

let mn = Infinity
let mx = -Infinity
let nan = false
for (let i = 0; i < m.data.length; i++) {
  const v = m.data[i]
  if (Number.isNaN(v)) nan = true
  if (v < mn) mn = v
  if (v > mx) mx = v
}
ok('alpha is 0..1 with no NaN', !nan && mn >= 0 && mx <= 1, `min=${mn.toFixed(2)} max=${mx.toFixed(2)}`)
ok('peak alpha reaches ~1', mx >= 0.99, `max=${mx.toFixed(2)}`)

// A box running off the right/bottom edge must be clamped so the region stays INSIDE the image —
// i.e. x+w<=1 and y+h<=1, not just each field <=1 (independent clamping would let it overhang and
// paint the matte past the photo). This asserts the real constraint, which the naive clamp failed.
const clamped = ellipseMask({ x: 0.8, y: 0.9, w: 0.5, h: 0.5 })
ok(
  'region stays inside the image (x+w<=1, y+h<=1)',
  clamped.region.x >= 0 &&
    clamped.region.y >= 0 &&
    clamped.region.x + clamped.region.w <= 1.0001 &&
    clamped.region.y + clamped.region.h <= 1.0001,
  JSON.stringify(clamped.region),
)

console.log(failures === 0 ? '\nAll ellipseMask checks passed.' : `\n${failures} ellipseMask check(s) FAILED.`)
process.exit(failures === 0 ? 0 : 1)

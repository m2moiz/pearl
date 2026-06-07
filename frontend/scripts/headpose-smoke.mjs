// Pure-node smoke test for headPose(landmarks). Builds sparse landmark arrays (only the
// indices headPose reads: 1, 10, 152, 234, 454) and asserts yaw/pitch sign + magnitude.
// Run:  node frontend/scripts/headpose-smoke.mjs

import { headPose } from '../src/lib/faceMesh.js'

let failures = 0
const check = (name, cond, detail) => {
  if (!cond) failures++
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`)
}

// 468-length array of forward-ish points; override the indices headPose uses.
function face({ nose, brow = 0.3, chin = 0.7, left = 0.3, right = 0.7 }) {
  const lm = Array.from({ length: 468 }, () => ({ x: 0.5, y: 0.5 }))
  lm[1] = { x: nose.x, y: nose.y }
  lm[10] = { x: 0.5, y: brow }
  lm[152] = { x: 0.5, y: chin }
  lm[234] = { x: left, y: 0.5 }
  lm[454] = { x: right, y: 0.5 }
  return lm
}

const fwd = headPose(face({ nose: { x: 0.5, y: 0.5 } }))
console.log('forward:', JSON.stringify(fwd))
check('forward yaw ~0', Math.abs(fwd.yaw) < 0.05, `yaw=${fwd.yaw.toFixed(3)}`)
check('forward pitch ~0', Math.abs(fwd.pitch) < 0.05, `pitch=${fwd.pitch.toFixed(3)}`)

const right = headPose(face({ nose: { x: 0.6, y: 0.5 } }))
console.log('nose toward 454 side:', JSON.stringify(right))
check('yaw positive toward 454', right.yaw > 0.3, `yaw=${right.yaw.toFixed(3)}`)

const left = headPose(face({ nose: { x: 0.4, y: 0.5 } }))
console.log('nose toward 234 side:', JSON.stringify(left))
check('yaw negative toward 234', left.yaw < -0.3, `yaw=${left.yaw.toFixed(3)}`)

const down = headPose(face({ nose: { x: 0.5, y: 0.6 } }))
console.log('nose toward chin:', JSON.stringify(down))
check('pitch positive looking down', down.pitch > 0.3, `pitch=${down.pitch.toFixed(3)}`)

const up = headPose(face({ nose: { x: 0.5, y: 0.4 } }))
console.log('nose toward brow:', JSON.stringify(up))
check('pitch negative looking up', up.pitch < -0.3, `pitch=${up.pitch.toFixed(3)}`)

check('guards: empty -> {0,0}', headPose([]).yaw === 0 && headPose(null).pitch === 0)

console.log(`\n${failures === 0 ? 'ALL CHECKS PASSED' : failures + ' CHECK(S) FAILED'}`)
process.exit(failures === 0 ? 0 : 1)

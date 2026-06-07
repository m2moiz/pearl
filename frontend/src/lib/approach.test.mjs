// Standalone proof for the approach state machine (no test framework in this repo).
// Run:  node src/lib/approach.test.mjs
//
// The FSM consumes per-frame {meshPresent, interOcular, now} and decides when the user has
// "pulled in for the macro close-up". interOcular (iris-to-iris distance) grows as the face
// nears the camera; growth is RELATIVE to the user's own lock baseline (a ratio, not an
// absolute distance) so no skin-tone/scale threshold is baked in (equity, DETECTION-DESIGN.md).
//
// PRIMARY trigger (the laptop / fixed-camera reality): the face STAYS in frame as the user
// leans in, so we fire on SUSTAINED closeness — current growth >= growthRatio held for
// closeupHoldMs. The face never has to leave the frame.
// ALTERNATE trigger (phone brought right up to the eye): grew during the lock, then the mesh
// is LOST — still fires.
import { makeApproachTracker, APPROACH_DEFAULTS } from './approach.js'

let failures = 0
const ok = (name, cond, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'} — ${name}${detail ? `  (${detail})` : ''}`)
  if (!cond) failures++
}

const D = APPROACH_DEFAULTS
ok('defaults exported', D && D.lockFrames === 8 && D.growthRatio >= 0.2 && D.closeupHoldMs > 0,
  JSON.stringify(D))

function driveLock(t, io, startNow, step = 33) {
  let r, now = startNow
  for (let i = 0; i < D.lockFrames; i++) { r = t.update({ meshPresent: true, interOcular: io, now }); now += step }
  return { r, now }
}

// 1. Starts seeking.
ok('starts seeking', makeApproachTracker().update({ meshPresent: false, interOcular: 0, now: 0 }).approach === 'seeking')

// 2. Locks after lockFrames consecutive mesh frames.
{
  const t = makeApproachTracker()
  const { r } = driveLock(t, 0.10, 0)
  ok('locked after lockFrames present frames', r.approach === 'locked', r.approach)
}

// 3. ≥approachRatio growth while locked → approaching (coaching).
{
  const t = makeApproachTracker()
  let { now } = driveLock(t, 0.10, 0)
  const r = t.update({ meshPresent: true, interOcular: 0.10 * (1 + D.approachRatio + 0.01), now })
  ok('approaching on ≥approachRatio growth', r.approach === 'approaching', r.approach)
}

// 4. PRIMARY: sustained closeness (mesh stays PRESENT) fires closeup — the laptop case.
{
  const t = makeApproachTracker()
  let { now } = driveLock(t, 0.10, 0)
  const closeIo = 0.10 * (1 + D.growthRatio + 0.05) // comfortably past growthRatio
  let fired = null
  for (let i = 0; i < 40 && !fired; i++) {
    const r = t.update({ meshPresent: true, interOcular: closeIo, now })
    if (r.closeupFired) fired = r
    now += 33
  }
  ok('sustained closeness (face still tracked) fires closeup', !!fired && fired.approach === 'closeup',
    fired ? fired.approach : 'never fired')
  ok('closeupFired is one-shot', fired && t.update({ meshPresent: true, interOcular: closeIo, now }).closeupFired === false)
}

// 5. Retreat before the hold elapses → does NOT fire (current growth drops as they pull back).
{
  const t = makeApproachTracker()
  let { now } = driveLock(t, 0.10, 0)
  t.update({ meshPresent: true, interOcular: 0.15, now }); now += 33 // close (starts the hold)
  // immediately pull back to baseline for longer than the hold window
  let r
  for (let i = 0; i < 30; i++) { r = t.update({ meshPresent: true, interOcular: 0.10, now }); now += 33 }
  ok('retreat before hold → no closeup', !r.closeupFired && r.approach !== 'closeup', r.approach)
}

// 6. ALTERNATE: grew during the lock, then mesh LOST (phone-to-eye) → fires closeup.
{
  const t = makeApproachTracker()
  let { now } = driveLock(t, 0.10, 0)
  t.update({ meshPresent: true, interOcular: 0.10 * (1 + D.growthRatio + 0.05), now }) // one close frame (peak grows)
  const lastGood = now
  const r = t.update({ meshPresent: false, interOcular: 0, now: lastGood + D.meshLostMs + 150 })
  ok('grew-then-lost fires closeup (phone path)', r.closeupFired && r.approach === 'closeup', r.approach)
}

// 7. Brief blink during the close-hold is absorbed (does not fire on the blink, no reset).
{
  const t = makeApproachTracker()
  let { now } = driveLock(t, 0.10, 0)
  t.update({ meshPresent: true, interOcular: 0.15, now }); now += 33
  const blink = t.update({ meshPresent: false, interOcular: 0, now: now + (D.meshLostMs - 50) })
  ok('blink within window does not fire', !blink.closeupFired && blink.approach !== 'closeup', blink.approach)
}

// 7b. Hysteresis: once 'approaching', a small dip BELOW approachRatio (but above the exit
//     threshold) must NOT chatter back to 'locked' — that flicker drove the zoom in/out.
{
  const t = makeApproachTracker()
  let { now } = driveLock(t, 0.10, 0)
  t.update({ meshPresent: true, interOcular: 0.10 * (1 + D.approachRatio + 0.02), now }); now += 33 // enter approaching
  // dip to a growth between approachExitRatio and approachRatio
  const dipIo = 0.10 * (1 + (D.approachExitRatio + D.approachRatio) / 2)
  const r = t.update({ meshPresent: true, interOcular: dipIo, now })
  ok('approaching is sticky on a small dip (hysteresis)', r.approach === 'approaching', r.approach)
  // a big dip below the exit threshold DOES return to locked
  const r2 = t.update({ meshPresent: true, interOcular: 0.10 * (1 + D.approachExitRatio - 0.02), now: now + 33 })
  ok('big dip below exit → back to locked', r2.approach === 'locked', r2.approach)
}

// 8. reset() returns to seeking.
{
  const t = makeApproachTracker()
  driveLock(t, 0.10, 0)
  t.reset()
  ok('reset → seeking', t.update({ meshPresent: false, interOcular: 0, now: 9999 }).approach === 'seeking')
}

console.log(failures === 0 ? '\nAll approach FSM checks passed.' : `\n${failures} check(s) FAILED.`)
process.exit(failures === 0 ? 0 : 1)

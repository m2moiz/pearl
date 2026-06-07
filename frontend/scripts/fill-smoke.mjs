// Pure-node smoke test + tuning model for the Face-ID scan-ring fill (FaceMeshOverlay.jsx).
// Mirrors the EXACT capacitor-charge fill math so the "feel" knobs can be reasoned about
// without a webcam: how long a SUSTAINED head turn takes to green the ring at a given
// FILL_GAIN / YAW_TARGET. The real feel is still a human call on a real camera — this just
// tells you which way to turn the dials so you're not tuning blind.
// Run:  node frontend/scripts/fill-smoke.mjs
//
// Keep these constants in sync with FaceMeshOverlay.jsx (they are duplicated, not imported,
// because the component pulls in @mediapipe/tasks-vision which is browser-only).

const N_TICKS = 48
const FILL_GAIN = 0.028
const YAW_TARGET = 0.34
const TURN_DEADZONE = 0.06
const COMPLETE_FRAC = 0.9 // fraction of ticks filled to count the ring "complete"
const DONE_TICK = 0.55 // a tick counts as filled above this level
const FPS = 60

const clamp01 = (v) => Math.min(1, Math.max(0, v))
const secs = (frames) => (frames / FPS).toFixed(2)

let failures = 0
const check = (name, cond, detail) => {
  if (!cond) failures++
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`)
}

// Frame-by-frame replica of the component's fill loop, driven by a yaw(frame) signal
// (relative to the neutral baseline). Returns the frame where one side first crosses
// DONE_TICK and where the whole ring crosses COMPLETE_FRAC (null if never within maxF).
function simulate({ gain = FILL_GAIN, yawTarget = YAW_TARGET, deadzone = TURN_DEADZONE, rel, maxF = 2000 }) {
  const filled = new Float32Array(N_TICKS)
  let coverPos = 0
  let coverNeg = 0
  let prevSum = -1
  let monotonic = true
  let sideDoneF = null
  let completeF = null
  const span = Math.max(0.01, yawTarget - deadzone)
  for (let f = 0; f < maxF; f++) {
    const r = rel(f)
    const drivePos = clamp01((r - deadzone) / span)
    const driveNeg = clamp01((-r - deadzone) / span)
    coverPos += (1 - coverPos) * gain * drivePos
    coverNeg += (1 - coverNeg) * gain * driveNeg
    let done = 0
    let sum = 0
    for (let i = 0; i < N_TICKS; i++) {
      const a = -Math.PI / 2 + (i / N_TICKS) * Math.PI * 2
      const wPos = (Math.cos(a) + 1) / 2 // 1 on the +x side, 0 on the -x side
      const target = wPos * coverPos + (1 - wPos) * coverNeg
      if (target > filled[i]) filled[i] = target // latch (never un-fill)
      sum += filled[i]
      if (filled[i] > DONE_TICK) done++
    }
    if (sum < prevSum - 1e-9) monotonic = false
    prevSum = sum
    if (sideDoneF === null && (coverPos > DONE_TICK || coverNeg > DONE_TICK)) sideDoneF = f
    if (completeF === null && done / N_TICKS >= COMPLETE_FRAC) {
      completeF = f
      break
    }
  }
  return { sideDoneF, completeF, monotonic }
}

// Analytic frames for ONE side to reach threshold T at full drive: 1 - cover = (1 - gain)^n.
const framesTo = (T, gain) => Math.ceil(Math.log(1 - T) / Math.log(1 - gain))

// Canonical user motion: turn fully one way and hold until that side is ~maxed, then fully
// the other way and hold. A deadzone-clearing "full turn" = yawTarget.
function turnBothWays(yawTarget, switchAtFrame) {
  return (f) => (f < switchAtFrame ? yawTarget : -yawTarget)
}

// ── Tuning table: per-side fill time + full-ring completion across candidate gains ─────────
console.log('\nScan-ring fill model @ ' + FPS + 'fps  (YAW_TARGET=' + YAW_TARGET + ', deadzone=' + TURN_DEADZONE + ')')
console.log('Active-turn time = the user actually holding a full turn; head movement between')
console.log('sides is extra. "ring complete" = turn one way to ~92%, then the other way.\n')
console.log('  gain    side→0.55   side→0.80   ring complete (both ways)')
console.log('  ' + '-'.repeat(58))
const GAINS = [0.015, 0.02, 0.028, 0.04, 0.06]
for (const g of GAINS) {
  const switchAt = framesTo(0.92, g)
  const { completeF } = simulate({ gain: g, rel: turnBothWays(YAW_TARGET, switchAt) })
  const s55 = framesTo(0.55, g)
  const s80 = framesTo(0.8, g)
  const mark = Math.abs(g - FILL_GAIN) < 1e-9 ? '  <- current' : ''
  const comp = completeF === null ? 'never' : `${secs(completeF)}s (${completeF}f)`
  console.log(
    `  ${g.toFixed(3)}   ${secs(s55)}s (${String(s55).padStart(3)}f)  ${secs(s80)}s (${String(s80).padStart(3)}f)  ${comp}${mark}`,
  )
}

// ── Assertions on the CURRENT settings ────────────────────────────────────────────────────
console.log('')
const switchAt = framesTo(0.92, FILL_GAIN)
const cur = simulate({ rel: turnBothWays(YAW_TARGET, switchAt) })
console.log(
  `current: side→0.55 in ${secs(framesTo(0.55, FILL_GAIN))}s, ` +
    `full ring in ${cur.completeF === null ? 'never' : secs(cur.completeF) + 's'} of active turning`,
)

check('fill never decreases (monotonic latch)', cur.monotonic)
check(
  'a single full turn finishes one side before the whole ring',
  cur.sideDoneF !== null && cur.completeF !== null && cur.sideDoneF < cur.completeF,
  `sideDone=${cur.sideDoneF}f, complete=${cur.completeF}f`,
)
check(
  'ring completes within a sane sustained-scan window (0.8s–5s active turning)',
  cur.completeF !== null && cur.completeF >= 0.8 * FPS && cur.completeF <= 5 * FPS,
  `complete=${cur.completeF}f (${secs(cur.completeF)}s)`,
)
// Higher gain must reach green in fewer frames (knob direction is correct).
const lo = simulate({ gain: 0.02, rel: turnBothWays(YAW_TARGET, framesTo(0.92, 0.02)) })
const hi = simulate({ gain: 0.04, rel: turnBothWays(YAW_TARGET, framesTo(0.92, 0.04)) })
check(
  'higher FILL_GAIN => faster fill (monotonic in gain)',
  lo.completeF !== null && hi.completeF !== null && hi.completeF < lo.completeF,
  `gain0.02=${lo.completeF}f, gain0.04=${hi.completeF}f`,
)
// Turning only ONE way must NOT complete the ring (the "you missed a bit" cue).
const oneWay = simulate({ rel: () => YAW_TARGET, maxF: 2000 })
check(
  'turning only one way never completes the ring (forces both-way scan)',
  oneWay.completeF === null,
  `oneWay complete=${oneWay.completeF}`,
)

console.log(`\n${failures === 0 ? 'ALL CHECKS PASSED' : failures + ' CHECK(S) FAILED'}`)
process.exit(failures === 0 ? 0 : 1)

// Approach state machine for the Stage-1 → Stage-2 "auto-handoff".
//
// Pure and framework-free (no MediaPipe, no DOM) so it's unit-testable under node — see
// approach.test.mjs. FaceMeshOverlay.loop() feeds it one frame per tick and emits the result;
// CameraCapture reacts to `closeupFired` by zooming into the eye and starting the hold-steady
// auto-capture.
//
// Growth is measured on interOcular (iris-to-iris distance) — RELATIVE to the user's own lock
// baseline (a ratio, not an absolute distance), so no skin-tone- or scale-dependent threshold is
// baked in (equity, DETECTION-DESIGN.md).
//
// PRIMARY trigger — the laptop / fixed-camera reality: the face STAYS in frame as the user leans
// in (MediaPipe keeps tracking it), so we fire on SUSTAINED closeness: current growth past
// `growthRatio`, held for `closeupHoldMs`. The face never has to leave the frame. (An earlier
// design fired only on "mesh lost" — that never happens on a laptop, so nothing happened.)
// ALTERNATE trigger — a phone brought right up to the eye: grew during the lock, then mesh LOST.
//
// ALL constants below are PROPOSED starting values. Tune against live `window.__pearlApproachState`
// logs (move-in / walk-away / blink / lid-pull) — auto-capture stays behind a flag until then.

export const APPROACH_DEFAULTS = {
  lockFrames: 8, // consecutive mesh-present frames to commit a lock
  lockRecencyMs: 1500, // the mesh-lost alternate must follow a lock within this window
  approachRatio: 0.12, // interOcular growth from lock baseline to ENTER 'approaching' (coaching)
  approachExitRatio: 0.06, // hysteresis: once approaching, only drop back to locked below this
  growthRatio: 0.28, // current interOcular growth from lock baseline that counts as "close in"
  closeupHoldMs: 300, // must hold past growthRatio this long before closeup fires
  meshLostMs: 250, // mesh gone at least this long to count as "lost" (> HOLD_MS=120; absorbs blinks)
}

const SEEKING = 'seeking'
const LOCKED = 'locked'
const APPROACHING = 'approaching'
const CLOSEUP = 'closeup'

export function makeApproachTracker(opts = {}) {
  const cfg = { ...APPROACH_DEFAULTS, ...opts }
  let s

  function reset() {
    s = {
      stage: SEEKING,
      lockCount: 0,
      lockedAt: 0, // performance.now() of the committed lock (0 = not locked)
      ioAtLock: 0, // interOcular when the lock committed
      ioPeak: 0, // max interOcular seen during this lock (for the mesh-lost alternate)
      lastGoodTime: 0, // performance.now() of the last mesh-present frame
      closeSince: 0, // performance.now() since current growth first crossed growthRatio (0 = not close)
      fired: false, // closeup already latched
    }
  }
  reset()

  // frame: { meshPresent, interOcular, now } → { approach, closeupFired, meshLostMs }
  function update({ meshPresent, interOcular, now }) {
    if (s.stage === CLOSEUP) {
      return { approach: CLOSEUP, closeupFired: false, meshLostMs: meshPresent ? 0 : now - s.lastGoodTime }
    }

    if (meshPresent) {
      s.lastGoodTime = now
      s.lockCount += 1
      if (s.lockedAt === 0 && s.lockCount >= cfg.lockFrames) {
        s.lockedAt = now
        s.ioAtLock = interOcular
        s.ioPeak = interOcular
        s.stage = LOCKED
      }
      if (s.lockedAt > 0) {
        if (interOcular > s.ioPeak) s.ioPeak = interOcular
        // CURRENT growth (vs lock baseline) — drops if they pull back, so the hold can reset.
        const cur = s.ioAtLock > 0 ? (interOcular - s.ioAtLock) / s.ioAtLock : 0
        if (!s.fired && cur >= cfg.growthRatio) {
          if (!s.closeSince) s.closeSince = now
          s.stage = APPROACHING
          if (now - s.closeSince >= cfg.closeupHoldMs) {
            s.fired = true
            s.stage = CLOSEUP
            return { approach: CLOSEUP, closeupFired: true, meshLostMs: 0 }
          }
        } else if (cur >= cfg.approachRatio) {
          s.stage = APPROACHING
          s.closeSince = 0
        } else if (s.stage === APPROACHING && cur >= cfg.approachExitRatio) {
          // Hysteresis: stay 'approaching' on a small dip so the state (and the live zoom it
          // drives) doesn't chatter — only fall back to 'locked' below approachExitRatio.
          s.closeSince = 0
        } else {
          s.stage = LOCKED
          s.closeSince = 0
        }
      }
      return { approach: s.stage, closeupFired: false, meshLostMs: 0 }
    }

    // Mesh absent.
    const meshLostMs = s.lastGoodTime > 0 ? now - s.lastGoodTime : Infinity

    // Blink / single-frame dropout: hold current state, don't fire, don't reset.
    if (meshLostMs <= cfg.meshLostMs) {
      return { approach: s.stage, closeupFired: false, meshLostMs }
    }

    // Alternate (phone-to-eye): grew during the lock (peak), then genuinely lost → fire.
    const peakGrowth = s.ioAtLock > 0 ? (s.ioPeak - s.ioAtLock) / s.ioAtLock : 0
    if (!s.fired && s.lockedAt > 0 && now - s.lockedAt < cfg.lockRecencyMs && peakGrowth >= cfg.growthRatio) {
      s.fired = true
      s.stage = CLOSEUP
      return { approach: CLOSEUP, closeupFired: true, meshLostMs }
    }

    // Walked away / lock went stale → reset to seeking (keep `fired` so we don't re-arm).
    const wasFired = s.fired
    reset()
    s.fired = wasFired
    return { approach: SEEKING, closeupFired: false, meshLostMs }
  }

  return { update, reset }
}

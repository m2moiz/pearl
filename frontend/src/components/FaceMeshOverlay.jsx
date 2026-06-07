import { useEffect, useRef } from 'react'
import { FaceLandmarker } from '@mediapipe/tasks-vision'
import { getFaceLandmarker, eyeRoiFromLandmarks, headPose } from '../lib/faceMesh.js'
import { makeLandmarkSmoother } from '../lib/oneEuro.js'
import { makeApproachTracker } from '../lib/approach.js'

// Stage-1 live overlay: an iPhone-Face-ID-enrollment-style scan over the live (CSS-mirrored)
// <video>. A fixed ring of tick marks frames the circular camera; the ticks fill green as the
// user turns their head (the arc the nose points at fills), the dot field populates with
// progress, and a checkmark draws when the ring completes. Pure guidance + "wow" — produces NO
// hemoglobin value. It also surfaces the eye box (for Stage-2 ROI seeding) and a coarse phase.
//
// This is an original implementation of a radial-progress pattern driven by head pose — not a
// copy of Apple's proprietary assets.
//
// Contract:
//   <FaceMeshOverlay videoRef={ref} active={bool} onState={(s) => {}} />
//     onState s = { phase:'searching'|'scanning'|'complete', boxNorm:{x,y,w,h}|null,
//                   closeness:number, progress:number }
//
// Traps handled: symmetric scaleX(-1) on the canvas (no per-coord flip); object-cover crop
// mapping; single rAF loop gated on video.currentTime; reused-singleton landmarker (never
// .close()); reduced-motion fallback; silent failure if the model can't load; hold-last-good.

const PHASE_DEBOUNCE = 5 // frames a searching/scanning phase must persist before committing
// Keep the last good detection painted this long on an empty frame. Short — a long hold freezes
// the mesh well behind the face during a fast move (motion blur -> dropped detection), which
// reads as "the mesh came off my face". A brief bridge still hides single-frame dropouts.
const HOLD_MS = 120

// Landmark smoothing (One Euro filter, see lib/oneEuro.js). Buttery at rest (kills jitter),
// responsive during motion (low lag), plus a forward prediction that cancels the ~1-frame
// inference latency so the mesh sits ON the face instead of trailing it. Live-tunable in dev via
//   window.__pearlSmooth = { minCutoff, beta, predictMs, dCutoff, holdMs }
const SMOOTH_MIN_CUTOFF = 1.5 // lower = smoother/calmer at rest
const SMOOTH_BETA = 3.0 // higher = snappier during motion (less lag)
const SMOOTH_PREDICT_MS = 20 // forward prediction (ms) to cancel inference lag; 0 disables
const SMOOTH_DCUTOFF = 1.0

// Scan-ring tuning.
const N_TICKS = 48
// Head-turn yaw (relative to a neutral baseline) that counts as a "full-strength" turn —
// drives the fill at full rate. Smaller turns fill proportionally slower.
const YAW_TARGET = 0.34
const TURN_DEADZONE = 0.06 // ignore tiny jitter near neutral
// Exponential fill: each frame a side's fill closes this fraction of its remaining gap to
// full (scaled by current turn strength). Fast at first, asymptotically slow near green, so
// reaching green takes a sustained turn rather than a flick. Lower = slower / harder.
const FILL_GAIN = 0.028
const COMPLETE_FRAC = 0.9 // fraction of ticks filled to count as "scan complete"
const DONE_TICK = 0.55 // a tick counts as filled above this level
const CHECK_MS = 380 // checkmark draw-in duration
// After the scan completes: hold the full ring + checkmark this long (so it registers), then fade
// the whole scan overlay (ring, dots, checkmark) out — Apple-style — handing the moment to the
// segmentation reveal underneath.
const COMPLETE_HOLD_MS = 900
const FADE_OUT_MS = 700

// Apple system green (#34C759 / highlight #30D158) + a neutral gray for unfilled ticks.
const GREEN = [52, 199, 89]
const GREEN_BRIGHT = [48, 209, 88]
const GRAY = [184, 184, 190]
// Dot-projector field gradient: a cool cyan at the top of the face easing into Apple green at
// the bottom — a "depth scan" sweep rather than a flat green.
const DOT_TOP = [56, 189, 248]
const DOT_BOT = [52, 199, 89]

export default function FaceMeshOverlay({ videoRef, active, onState }) {
  const canvasRef = useRef(null)
  const rafRef = useRef(0)
  const landmarkerRef = useRef(null)
  const lastVideoTimeRef = useRef(-1)
  const mountedRef = useRef(true)
  const onStateRef = useRef(onState)
  const detectionCacheRef = useRef({ landmarks: null, eye: null })
  const lastGoodRef = useRef({ landmarks: null, eye: null, t: 0 })
  const smootherRef = useRef(null) // One Euro landmark smoother (created/reset on activate)
  const approachTrackerRef = useRef(null) // approach FSM (closeup auto-handoff); created/reset on activate
  const reduceMotionRef = useRef(false)

  // Scan fill state (persists across frames; reset on (re)activate).
  const filledRef = useRef(new Float32Array(N_TICKS))
  const completeAtRef = useRef(0) // performance.now() when the ring first completed (0 = not yet)
  // Head-turn tracking: a neutral baseline yaw + the most the user has turned each way.
  const yawBaseRef = useRef(null) // averaged neutral yaw (null until calibrated)
  const yawCalRef = useRef({ sum: 0, n: 0 })
  const coverPosRef = useRef(0) // accumulated fill of the +rel side (0..1, monotonic)
  const coverNegRef = useRef(0) // accumulated fill of the -rel side (0..1, monotonic)

  // Debounce bookkeeping for phase transitions.
  const committedPhaseRef = useRef('searching')
  const candidatePhaseRef = useRef('searching')
  const candidateCountRef = useRef(0)
  const lastStateSentRef = useRef(null)

  useEffect(() => {
    onStateRef.current = onState
  }, [onState])

  useEffect(() => {
    mountedRef.current = true
    const canvas = canvasRef.current
    const video = videoRef?.current
    if (!active || !canvas || !video) {
      clearCanvas()
      return undefined
    }

    reduceMotionRef.current =
      typeof window !== 'undefined' &&
      !!window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches

    // Fresh scan each time the camera step opens.
    const resetScan = () => {
      filledRef.current = new Float32Array(N_TICKS)
      completeAtRef.current = 0
      yawBaseRef.current = null
      yawCalRef.current = { sum: 0, n: 0 }
      coverPosRef.current = 0
      coverNegRef.current = 0
      committedPhaseRef.current = 'searching'
      candidatePhaseRef.current = 'searching'
      candidateCountRef.current = 0
      approachTrackerRef.current?.reset()
    }
    resetScan()

    // Fresh approach FSM each time the camera step opens (closeup auto-handoff detector).
    approachTrackerRef.current = makeApproachTracker()

    // Fresh landmark smoother each time the camera step opens.
    smootherRef.current = makeLandmarkSmoother(478, {
      minCutoff: SMOOTH_MIN_CUTOFF,
      beta: SMOOTH_BETA,
      dCutoff: SMOOTH_DCUTOFF,
      predictMs: SMOOTH_PREDICT_MS,
    })

    // Dev-only: re-run the scan from zero without leaving/re-entering the camera step, so the
    // feel of a fresh turn can be tested repeatedly. `window.__pearlScanReset()` in the console.
    if (import.meta.env.DEV && typeof window !== 'undefined') {
      window.__pearlScanReset = resetScan
      // Force the scan to "complete" right now (drives the reveal in a headless test with no face).
      window.__pearlForceComplete = () => {
        completeAtRef.current = performance.now()
      }
    }

    let cancelled = false

    getFaceLandmarker()
      .then((lm) => {
        if (cancelled || !mountedRef.current) return
        landmarkerRef.current = lm
        rafRef.current = requestAnimationFrame(loop)
      })
      .catch(() => {
        if (cancelled) return
        clearCanvas()
        emit({ phase: 'searching', boxNorm: null, closeness: 0, progress: 0, approach: 'seeking', closeupFired: false, eyeBox: null, interOcular: 0, meshLostMs: 0 })
      })

    return () => {
      cancelled = true
      mountedRef.current = false
      cancelAnimationFrame(rafRef.current)
      rafRef.current = 0
      lastVideoTimeRef.current = -1
      landmarkerRef.current = null // do NOT .close() — reused singleton
      clearCanvas()
      if (import.meta.env.DEV && typeof window !== 'undefined') {
        delete window.__pearlScanReset
        delete window.__pearlForceComplete
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, videoRef])

  function clearCanvas() {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height)
  }

  function emit(state) {
    const prev = lastStateSentRef.current
    if (
      prev &&
      prev.phase === state.phase &&
      prev.approach === state.approach &&
      !state.closeupFired && // a one-shot closeup event must always reach the consumer
      sameBox(prev.boxNorm, state.boxNorm) &&
      Math.abs(prev.closeness - state.closeness) < 0.01 &&
      Math.abs((prev.progress || 0) - (state.progress || 0)) < 0.02
    ) {
      return
    }
    lastStateSentRef.current = state
    onStateRef.current?.(state)
  }

  function loop() {
    if (!mountedRef.current) return
    rafRef.current = requestAnimationFrame(loop)

    const canvas = canvasRef.current
    const video = videoRef?.current
    const lm = landmarkerRef.current
    if (!canvas || !video || !lm) return

    const vidW = video.videoWidth
    const vidH = video.videoHeight
    if (!vidW || !vidH) return

    const rect = canvas.getBoundingClientRect()
    const boxW = rect.width || canvas.clientWidth
    const boxH = rect.height || canvas.clientHeight
    if (!boxW || !boxH) return
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const wantW = Math.round(boxW * dpr)
    const wantH = Math.round(boxH * dpr)
    if (canvas.width !== wantW || canvas.height !== wantH) {
      canvas.width = wantW
      canvas.height = wantH
    }
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    // object-cover crop mapping (normalized landmark -> displayed CSS px).
    const scale = Math.max(boxW / vidW, boxH / vidH)
    const dispW = vidW * scale
    const dispH = vidH * scale
    const offX = (boxW - dispW) / 2
    const offY = (boxH - dispH) / 2
    const toPx = (nx, ny) => [offX + nx * dispW, offY + ny * dispH]

    // Dev-only live smoothing knobs (browser console):
    //   window.__pearlSmooth = { minCutoff, beta, predictMs, dCutoff, holdMs }
    // Any omitted field keeps its baked default.
    const smoothKnobs =
      import.meta.env.DEV && typeof window !== 'undefined' ? window.__pearlSmooth || null : null

    // Detection (gated on frame advance; reuse cache otherwise).
    let landmarks = null
    let eye = null
    if (video.currentTime !== lastVideoTimeRef.current) {
      lastVideoTimeRef.current = video.currentTime
      try {
        const res = lm.detectForVideo(video, performance.now())
        landmarks = res?.faceLandmarks?.[0] || null
      } catch {
        landmarks = null
      }
      // One Euro smoothing + forward prediction: buttery at rest, glued to the face in motion.
      // (Only runs on a real detection, so the reused output buffer is safe to cache/hold below.)
      if (landmarks && smootherRef.current) {
        if (smoothKnobs) smootherRef.current.setParams(smoothKnobs)
        landmarks = smootherRef.current.filter(landmarks, performance.now())
      }
      if (landmarks) eye = eyeRoiFromLandmarks(landmarks)
      detectionCacheRef.current = { landmarks, eye }
      if (landmarks) lastGoodRef.current = { landmarks, eye, t: performance.now() }
    } else {
      landmarks = detectionCacheRef.current.landmarks
      eye = detectionCacheRef.current.eye
    }

    const now = performance.now()
    const holdMs = smoothKnobs && typeof smoothKnobs.holdMs === 'number' ? smoothKnobs.holdMs : HOLD_MS
    let drawLandmarks = landmarks
    let drawEye = eye
    if (!drawLandmarks && now - lastGoodRef.current.t < holdMs) {
      drawLandmarks = lastGoodRef.current.landmarks
      drawEye = lastGoodRef.current.eye
    }

    // ── Advance the scan fill from how far the head has turned each way ─────
    // Turning toward +rel fills the right half of the ring, toward -rel the left half;
    // top/bottom ticks need BOTH, so turning both ways fills the whole ring (and turning
    // only one way leaves the other side gray — the "you missed a bit" cue).
    if (drawLandmarks && !completeAtRef.current) {
      const dbg = typeof window !== 'undefined' ? window.__pearlScan : null
      const pose = dbg && typeof dbg.yaw === 'number' ? dbg : headPose(drawLandmarks)
      // Dev-only live knobs so the scan FEEL can be tuned in real time from the browser
      // console without an edit/reload cycle:
      //   window.__pearlTune = { fillGain: 0.028, yawTarget: 0.34, deadzone: 0.06 }
      // Any omitted field falls back to the baked constant. Stripped from production builds.
      let fillGain = FILL_GAIN
      let yawTarget = YAW_TARGET
      let deadzone = TURN_DEADZONE
      if (import.meta.env.DEV) {
        const t = typeof window !== 'undefined' ? window.__pearlTune : null
        if (t) {
          if (typeof t.fillGain === 'number') fillGain = t.fillGain
          if (typeof t.yawTarget === 'number') yawTarget = t.yawTarget
          if (typeof t.deadzone === 'number') deadzone = t.deadzone
        }
      }
      // Calibrate a neutral baseline from the first ~10 frames, then measure relative turn.
      if (yawBaseRef.current === null) {
        const cal = yawCalRef.current
        cal.sum += pose.yaw
        cal.n += 1
        if (cal.n >= 10) yawBaseRef.current = cal.sum / cal.n
      }
      const base = yawBaseRef.current ?? pose.yaw
      const rel = pose.yaw - base
      // Current turn strength each way (0..1) beyond a small deadzone.
      const span = Math.max(0.01, yawTarget - deadzone)
      const drivePos = Math.min(1, Math.max(0, (rel - deadzone) / span))
      const driveNeg = Math.min(1, Math.max(0, (-rel - deadzone) / span))
      // Exponential approach to full (capacitor charge): close a fraction of the remaining
      // gap each frame, scaled by how hard you're turning. Fast early, slow near green —
      // so reaching green takes a sustained turn, not a flick. Monotonic (never un-fills).
      coverPosRef.current += (1 - coverPosRef.current) * fillGain * drivePos
      coverNegRef.current += (1 - coverNegRef.current) * fillGain * driveNeg
      const coverPos = coverPosRef.current
      const coverNeg = coverNegRef.current
      const filled = filledRef.current
      for (let i = 0; i < N_TICKS; i++) {
        const a = -Math.PI / 2 + (i / N_TICKS) * Math.PI * 2
        const wPos = (Math.cos(a) + 1) / 2 // 1 on the +x side, 0 on the -x side
        const target = wPos * coverPos + (1 - wPos) * coverNeg
        if (target > filled[i]) filled[i] = target // latch (never un-fill)
      }
    }

    // progress = mean fill; completion latches.
    let sum = 0
    let done = 0
    for (let i = 0; i < N_TICKS; i++) {
      sum += filledRef.current[i]
      if (filledRef.current[i] > DONE_TICK) done++
    }
    const progress = sum / N_TICKS
    if (!completeAtRef.current && done / N_TICKS >= COMPLETE_FRAC) completeAtRef.current = now

    // ── Phase machine ───────────────────────────────────────────────────────
    let rawPhase
    if (completeAtRef.current) rawPhase = 'complete'
    else if (drawLandmarks) rawPhase = 'scanning'
    else rawPhase = 'searching'

    if (rawPhase === 'complete') {
      committedPhaseRef.current = 'complete' // latch instantly
    } else {
      if (rawPhase === candidatePhaseRef.current) candidateCountRef.current += 1
      else {
        candidatePhaseRef.current = rawPhase
        candidateCountRef.current = 1
      }
      if (
        candidateCountRef.current >= PHASE_DEBOUNCE &&
        committedPhaseRef.current !== 'complete'
      ) {
        committedPhaseRef.current = candidatePhaseRef.current
      }
    }
    const phase = committedPhaseRef.current

    // ── Approach FSM (the Stage-1 → Stage-2 closeup auto-handoff) ───────────
    // Fed with the REAL per-frame detection (`landmarks`/`eye`, null when the face is lost),
    // NOT the hold-bridged drawLandmarks — the FSM does its own blink debounce. interOcular
    // is measured while the irises are visible and latched as a peak (see approach.js).
    const fsm = approachTrackerRef.current
      ? approachTrackerRef.current.update({
          meshPresent: !!landmarks,
          interOcular: eye?.interOcular || 0,
          now,
        })
      : { approach: 'seeking', closeupFired: false, meshLostMs: 0 }

    // Dev calibration hook: read `window.__pearlApproachState` live while physically doing
    // move-in / walk-away / blink / lid-pull to set the approach.js constants (rule 14).
    if (import.meta.env.DEV && typeof window !== 'undefined') {
      window.__pearlApproachState = {
        approach: fsm.approach,
        interOcular: eye?.interOcular || 0,
        closeness: drawEye ? drawEye.closeness : 0,
        meshPresent: !!landmarks,
        meshLostMs: fsm.meshLostMs,
        t: Math.round(now),
      }
    }

    emit({
      phase,
      boxNorm: drawEye ? { ...drawEye.box } : null,
      closeness: drawEye ? drawEye.closeness : 0,
      progress,
      approach: fsm.approach,
      closeupFired: fsm.closeupFired,
      eyeBox: drawEye?.eyeBox ? { ...drawEye.eyeBox } : null,
      interOcular: drawEye?.interOcular ?? 0,
      meshLostMs: fsm.meshLostMs,
    })

    // ── Draw ──────────────────────────────────────────────────────────────
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, boxW, boxH)
    const reduceMotion = reduceMotionRef.current

    // After completion, hold briefly then fade the entire scan overlay out (Apple-style),
    // leaving the background reveal underneath as the resting state.
    let fgAlpha = 1
    if (completeAtRef.current) {
      const since = now - completeAtRef.current
      const hold = CHECK_MS + COMPLETE_HOLD_MS
      if (since > hold) {
        fgAlpha = reduceMotion ? 0 : Math.max(0, 1 - (since - hold) / FADE_OUT_MS)
      }
    }
    if (fgAlpha > 0) {
      ctx.save()
      ctx.globalAlpha = fgAlpha
      if (drawLandmarks) drawDots(ctx, drawLandmarks, toPx, progress)
      drawScanRing(ctx, boxW, boxH, filledRef.current, phase, now, completeAtRef.current, reduceMotion)
      ctx.restore()
    }
  }

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-20 h-full w-full"
      style={{ transform: 'scaleX(-1)' }}
    />
  )
}

// ── helpers (module scope) ──────────────────────────────────────────────────

function sameBox(a, b) {
  if (!a || !b) return a === b
  return (
    Math.abs(a.x - b.x) < 0.004 &&
    Math.abs(a.y - b.y) < 0.004 &&
    Math.abs(a.w - b.w) < 0.004 &&
    Math.abs(a.h - b.h) < 0.004
  )
}

function rgb(c) {
  return `${c[0]}, ${c[1]}, ${c[2]}`
}
function mix(c1, c2, t) {
  return [
    Math.round(c1[0] + (c2[0] - c1[0]) * t),
    Math.round(c1[1] + (c2[1] - c1[1]) * t),
    Math.round(c1[2] + (c2[2] - c1[2]) * t),
  ]
}

// The dot-projector field: faint tessellation + landmark dots colored as a vertical cyan→green
// gradient down the face (a "depth scan" feel), brightening as the scan fills.
function drawDots(ctx, landmarks, toPx, progress) {
  // Vertical extent of the face (normalized) -> a top→bottom color ramp.
  let minY = 1
  let maxY = 0
  for (let i = 0; i < landmarks.length; i++) {
    const y = landmarks[i].y
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  const spanY = Math.max(1e-4, maxY - minY)
  const [, topPy] = toPx(0.5, minY)
  const [, botPy] = toPx(0.5, maxY)

  const tess = FaceLandmarker.FACE_LANDMARKS_TESSELATION
  const meshA = 0.06 + progress * 0.14
  if (tess && tess.length) {
    const grad = ctx.createLinearGradient(0, topPy, 0, botPy)
    grad.addColorStop(0, `rgba(${rgb(DOT_TOP)}, ${meshA})`)
    grad.addColorStop(1, `rgba(${rgb(DOT_BOT)}, ${meshA})`)
    ctx.beginPath()
    for (let i = 0; i < tess.length; i++) {
      const a = landmarks[tess[i].start]
      const b = landmarks[tess[i].end]
      if (!a || !b) continue
      const [ax, ay] = toPx(a.x, a.y)
      const [bx, by] = toPx(b.x, b.y)
      ctx.moveTo(ax, ay)
      ctx.lineTo(bx, by)
    }
    ctx.strokeStyle = grad
    ctx.lineWidth = 0.7
    ctx.stroke()
  }
  const dotA = 0.25 + progress * 0.5
  for (let i = 0; i < landmarks.length; i++) {
    const lm = landmarks[i]
    const t = (lm.y - minY) / spanY // 0 at the top of the face, 1 at the chin
    const [px, py] = toPx(lm.x, lm.y)
    ctx.fillStyle = `rgba(${rgb(mix(DOT_TOP, DOT_BOT, t))}, ${dotA})`
    ctx.beginPath()
    ctx.arc(px, py, 1.2 + progress * 0.6, 0, Math.PI * 2)
    ctx.fill()
  }
}

// Fixed ring of tick marks framing the circular camera. Gray when unfilled, Apple-green as the
// head points at each arc; solid + gentle pulse + checkmark when the scan completes.
function drawScanRing(ctx, boxW, boxH, filled, phase, now, completeAt, reduceMotion) {
  const cx = boxW / 2
  const cy = boxH / 2
  const R = Math.min(boxW, boxH) * 0.46
  if (!(R > 0)) return
  const TOP = -Math.PI / 2
  const TWO_PI = Math.PI * 2
  const complete = phase === 'complete'
  const pulse = complete && !reduceMotion ? 0.5 + 0.5 * Math.sin(now / 320) : 1

  ctx.lineCap = 'round'
  for (let i = 0; i < filled.length; i++) {
    const a = TOP + (i / filled.length) * TWO_PI
    const fill = complete ? 1 : filled[i]
    const color = complete ? GREEN_BRIGHT : mix(GRAY, GREEN, fill)
    const alpha = complete ? 0.85 + 0.15 * pulse : 0.32 + fill * 0.68
    const inner = R * (0.94 - fill * 0.03)
    const outer = R * (1.0 + fill * 0.05)
    const ca = Math.cos(a)
    const sa = Math.sin(a)
    ctx.beginPath()
    ctx.moveTo(cx + ca * inner, cy + sa * inner)
    ctx.lineTo(cx + ca * outer, cy + sa * outer)
    ctx.strokeStyle = `rgba(${rgb(color)}, ${alpha})`
    ctx.lineWidth = 2 + fill * 1.6
    ctx.stroke()
  }

  // Checkmark on completion (draws in over CHECK_MS).
  if (complete) {
    const t = reduceMotion ? 1 : Math.min(1, (now - completeAt) / CHECK_MS)
    const s = R * 0.22
    // A tick centered in the circle; two segments revealed by t. The canvas carries a
    // CSS scaleX(-1) (selfie mirror), and a checkmark is not mirror-symmetric — so the x of
    // each point is reflected around cx here, which the mirror then un-flips into a correct ✓.
    const p0 = [cx + s, cy + s * 0.05]
    const p1 = [cx + s * 0.25, cy + s * 0.7]
    const p2 = [cx - s, cy - s * 0.7]
    ctx.strokeStyle = `rgba(${rgb(GREEN_BRIGHT)}, ${0.85 + 0.15 * pulse})`
    ctx.lineWidth = Math.max(3, R * 0.045)
    ctx.lineJoin = 'round'
    ctx.beginPath()
    ctx.moveTo(p0[0], p0[1])
    if (t <= 0.5) {
      const k = t / 0.5
      ctx.lineTo(p0[0] + (p1[0] - p0[0]) * k, p0[1] + (p1[1] - p0[1]) * k)
    } else {
      ctx.lineTo(p1[0], p1[1])
      const k = (t - 0.5) / 0.5
      ctx.lineTo(p1[0] + (p2[0] - p1[0]) * k, p1[1] + (p2[1] - p1[1]) * k)
    }
    ctx.stroke()
  }
}

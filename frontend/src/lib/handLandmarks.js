// Stage 2 of conjunctiva detection: locate the HAND pulling the lower eyelid so the ROI lands on
// the EYE being examined — not the other (open) eye the redness search would otherwise grab.
//
// We run MediaPipe HandLandmarker on the CAPTURED STILL (IMAGE mode), NOT the live feed: the hand
// and the ROI box then live in the SAME image coordinate space, so there's no mirror/crop math to
// get wrong. When the lid is pulled down, the everted conjunctiva sits just ABOVE the fingertip
// that does the pulling — so we return a search region above the hand's highest point for the
// Stage-3 redness pass (detectConjunctiva) to refine the exact pink rim within.
//
// Assets are self-hosted under /public/mediapipe (see scripts/setup-mediapipe.mjs) so a live demo
// never depends on a CDN / conference wifi.

import { HandLandmarker, FilesetResolver } from '@mediapipe/tasks-vision'

let _handPromise = null

// Singleton — creating the graph is expensive; reuse across captures. Preload during the scan
// (call once on mount) so the first capture's Stage-2 pass is instant.
export function getHandLandmarker() {
  if (_handPromise) return _handPromise
  _handPromise = (async () => {
    const fileset = await FilesetResolver.forVisionTasks('/mediapipe/wasm')
    return HandLandmarker.createFromOptions(fileset, {
      baseOptions: {
        modelAssetPath: '/mediapipe/hand_landmarker.task',
        delegate: 'GPU', // falls back to CPU/WASM-SIMD automatically
      },
      runningMode: 'IMAGE',
      numHands: 2,
    })
  })().catch((err) => {
    _handPromise = null // allow retry on next attempt
    throw err
  })
  return _handPromise
}

const clamp01 = (v) => Math.min(1, Math.max(0, v))

// How big a search region to carry above the pulling fingertip (fractions of the image). Generous
// on purpose — it just has to CONTAIN the exposed pink rim; Stage 3's redness pass pins the exact
// box within it. ABOVE_BIAS keeps most of the region above the fingertip (where the conjunctiva is)
// with a sliver below for the lid margin.
const REGION_W = 0.42
const REGION_H = 0.3
const ABOVE_BIAS = 0.82

// Detect the pulling hand in a decoded still (<img>/<canvas>) and return:
//   { region:{x,y,w,h}, fingertip:{x,y}, handBbox:{x,y,w,h}, handCount }
// all normalized 0..1 in the IMAGE's own space — or null if no hand is found (caller then falls
// back to the landmark/redness path).
export async function conjunctivaRegionFromHand(imgElOrCanvas) {
  // Dev diagnostic: record WHY this returns null (model-load-fail vs detect-throw vs no-hand) so we
  // can tell on-device whether HandLandmarker even sees the fingers. Read window.__pearlHandDbg.
  const dbg = typeof window !== 'undefined' ? (window.__pearlHandDbg = {}) : {}
  if (!imgElOrCanvas) {
    dbg.reason = 'no-img'
    return null
  }
  let lm
  try {
    lm = await getHandLandmarker()
    dbg.modelLoaded = true
  } catch (e) {
    dbg.modelLoaded = false
    dbg.reason = 'model-load-failed'
    dbg.error = String((e && e.message) || e)
    return null
  }
  let res
  try {
    res = lm.detect(imgElOrCanvas)
  } catch (e) {
    dbg.reason = 'detect-threw'
    dbg.error = String((e && e.message) || e)
    return null
  }
  const hands = res?.landmarks || []
  dbg.handCount = hands.length
  if (!hands.length) {
    dbg.reason = 'no-hand-detected'
    return null
  }
  dbg.reason = 'ok'

  // Pick the hand reaching HIGHEST in the frame (smallest min-y). When you pull your lower lid
  // down, the finger doing it reaches up toward the eye — so the highest hand point is the finger
  // at the conjunctiva, which is exactly what we want to anchor on.
  let best = null
  for (const h of hands) {
    let tip = null
    let minY = 1
    const lo = { x: 1, y: 1 }
    const hi = { x: 0, y: 0 }
    for (const p of h) {
      if (p.y < minY) {
        minY = p.y
        tip = p
      }
      if (p.x < lo.x) lo.x = p.x
      if (p.y < lo.y) lo.y = p.y
      if (p.x > hi.x) hi.x = p.x
      if (p.y > hi.y) hi.y = p.y
    }
    if (!tip) continue
    const cand = { tip, minY, bbox: { x: lo.x, y: lo.y, w: hi.x - lo.x, h: hi.y - lo.y } }
    if (!best || cand.minY < best.minY) best = cand
  }
  if (!best) return null

  // The conjunctiva sits just above the topmost fingertip. Center the region on the fingertip x,
  // place it mostly above the fingertip y, and clamp inside the image.
  const x = clamp01(best.tip.x - REGION_W / 2)
  const y = clamp01(best.tip.y - REGION_H * ABOVE_BIAS)
  const region = {
    x,
    y,
    w: Math.min(REGION_W, 1 - x),
    h: Math.min(REGION_H, 1 - y),
  }
  return {
    region,
    fingertip: { x: best.tip.x, y: best.tip.y },
    handBbox: best.bbox,
    handCount: hands.length,
  }
}

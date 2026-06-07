// MediaPipe FaceLandmarker loader + eye-region helpers for the live "scan" overlay.
//
// Stage 1 of auto-detection: while the user frames their face in the live camera, we
// run FaceLandmarker (478 landmarks) to (a) drive the Face-ID-style scan animation and
// (b) locate the eye so we can seed the conjunctiva ROI. This produces NO hemoglobin
// value — it is guidance + "wow" only. The accurate conjunctiva detection happens on the
// captured still (see detectConjunctiva.js).
//
// Assets are SELF-HOSTED under /public/mediapipe (copied from @mediapipe/tasks-vision +
// the official float16 model) so a live demo never depends on a CDN / conference wifi.

import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision'
import { interOcular } from './eyeGeom.js'

// Lower-eyelid landmark rings (478-pt FaceMesh indices). The palpebral conjunctiva is
// exposed just *below* this arc when the lid is pulled down, so it's the anchor we grow
// the ROI downward from. LEFT/RIGHT are MediaPipe's labels (subject's perspective);
// which physical side they map to under the mirrored preview is confirmed visually.
export const LEFT_EYE = [362, 382, 381, 380, 374, 373, 390, 249, 263, 466, 388, 387, 386, 385, 384, 398]
export const RIGHT_EYE = [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246]
export const LEFT_LOWER_LID = [382, 381, 380, 374, 373, 390, 249]
export const RIGHT_LOWER_LID = [7, 163, 144, 145, 153, 154, 155]

let _landmarkerPromise = null

// Singleton — creating the graph is expensive; reuse across mounts.
export function getFaceLandmarker() {
  if (_landmarkerPromise) return _landmarkerPromise
  _landmarkerPromise = (async () => {
    const fileset = await FilesetResolver.forVisionTasks('/mediapipe/wasm')
    return FaceLandmarker.createFromOptions(fileset, {
      baseOptions: {
        modelAssetPath: '/mediapipe/face_landmarker.task',
        delegate: 'GPU', // falls back to CPU/WASM-SIMD automatically
      },
      runningMode: 'VIDEO',
      numFaces: 1,
      outputFaceBlendshapes: false,
      outputFacialTransformationMatrixes: false,
    })
  })().catch((err) => {
    _landmarkerPromise = null // allow retry on next mount
    throw err
  })
  return _landmarkerPromise
}

// IMAGE-mode FaceLandmarker for detecting on a captured STILL (the live overlay uses VIDEO mode).
// Running on the still keeps eye ROIs in the SAME coordinate space as the editor box — no selfie
// mirror or zoom-crop projection to get wrong (the bug that dogged the earlier ROI attempts).
let _imageLandmarkerPromise = null
export function getImageFaceLandmarker() {
  if (_imageLandmarkerPromise) return _imageLandmarkerPromise
  _imageLandmarkerPromise = (async () => {
    const fileset = await FilesetResolver.forVisionTasks('/mediapipe/wasm')
    return FaceLandmarker.createFromOptions(fileset, {
      baseOptions: {
        modelAssetPath: '/mediapipe/face_landmarker.task',
        delegate: 'GPU', // falls back to CPU/WASM-SIMD automatically
      },
      runningMode: 'IMAGE',
      numFaces: 1,
    })
  })().catch((err) => {
    _imageLandmarkerPromise = null // allow retry
    throw err
  })
  return _imageLandmarkerPromise
}

// Detect the face on a captured still (<img>/<canvas>) and return BOTH eyes' conjunctiva ROIs in
// the still's own normalized coords, or null if no face is found (caller then falls back).
export async function eyeRoisFromImage(imgElOrCanvas) {
  if (!imgElOrCanvas) return null
  let lm
  try {
    lm = await getImageFaceLandmarker()
  } catch {
    return null
  }
  let res
  try {
    res = lm.detect(imgElOrCanvas)
  } catch {
    return null
  }
  const lms = res?.faceLandmarks?.[0]
  if (!lms) return null
  return bothEyeRois(lms)
}

// Bounding box (normalized 0..1) over a set of landmark indices.
function bboxOf(landmarks, indices) {
  let minX = 1, minY = 1, maxX = 0, maxY = 0
  for (const i of indices) {
    const p = landmarks[i]
    if (!p) continue
    if (p.x < minX) minX = p.x
    if (p.y < minY) minY = p.y
    if (p.x > maxX) maxX = p.x
    if (p.y > maxY) maxY = p.y
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY }
}

// Build a normalized ROI biased DOWNWARD from an eye's lower-lid arc — that's where the everted
// conjunctiva sits when the lid is pulled down. `eye` is the eye's landmark bbox.
function conjunctivaRoi(eye) {
  const padX = eye.w * 0.08
  const x = clamp01(eye.x + padX)
  const w = clamp01(eye.w - padX * 2)
  const y = clamp01(eye.y + eye.h * 0.55) // start near the lower lid
  const h = clamp01(eye.h * 1.15) // extend ~1.1x the eye height downward
  return { x, y, w: Math.min(w, 1 - x), h: Math.min(h, 1 - y) }
}

// Pick the more open / larger eye and return a normalized ROI box biased DOWNWARD from the
// lower-lid arc. Coordinates are in the model's (un-mirrored) image space; callers mirror for
// the preview as needed.
export function eyeRoiFromLandmarks(landmarks) {
  if (!landmarks || landmarks.length < 468) return null
  const left = bboxOf(landmarks, LEFT_EYE)
  const right = bboxOf(landmarks, RIGHT_EYE)
  const eye = left.w * left.h >= right.w * right.h ? left : right // larger = closer/clearer
  return {
    box: conjunctivaRoi(eye),
    eyeBox: eye,
    // crude "is the eye big/close enough to capture" proxy = eye width fraction of frame
    closeness: eye.w,
    // scale-robust approach signal (iris-to-iris distance); grows as the phone nears the
    // face but, unlike eye.w, is NOT corrupted by pulling the lower lid. See eyeGeom.js.
    interOcular: interOcular(landmarks),
  }
}

// BOTH eyes' lower-lid conjunctiva ROIs (normalized, model space). The per-eye redness pass scores
// each ROI; only the PULLED eye has an exposed pink conjunctiva, so it wins — that's how we pick
// the eye being examined WITHOUT hand detection (which can't see the fingertip-pull gesture).
export function bothEyeRois(landmarks) {
  if (!landmarks || landmarks.length < 468) return null
  return {
    left: conjunctivaRoi(bboxOf(landmarks, LEFT_EYE)),
    right: conjunctivaRoi(bboxOf(landmarks, RIGHT_EYE)),
  }
}

// Approximate head pose from landmark geometry (no transformation-matrix needed).
// Returns { yaw, pitch } each roughly in [-1, 1]: yaw < 0 nose toward the 234-side,
// > 0 toward the 454-side; pitch < 0 looking up, > 0 looking down. Used to drive the
// Face-ID-style scan ring (which arc the user's head is pointing at). Pure — testable.
//   nose tip = 1 · left/right face-oval edges = 234 / 454 · brow = 10 · chin = 152
export function headPose(landmarks) {
  if (!landmarks || landmarks.length < 468) return { yaw: 0, pitch: 0 }
  const nose = landmarks[1]
  const left = landmarks[234]
  const right = landmarks[454]
  const brow = landmarks[10]
  const chin = landmarks[152]
  if (!nose || !left || !right || !brow || !chin) return { yaw: 0, pitch: 0 }
  const eps = 1e-4
  const halfW = Math.abs(right.x - left.x) / 2 || eps
  const halfH = Math.abs(chin.y - brow.y) / 2 || eps
  const yaw = (nose.x - (left.x + right.x) / 2) / halfW
  const pitch = (nose.y - (brow.y + chin.y) / 2) / halfH
  const clamp = (v) => Math.min(1.5, Math.max(-1.5, v))
  return { yaw: clamp(yaw), pitch: clamp(pitch) }
}

function clamp01(v) {
  return Math.min(1, Math.max(0, v))
}

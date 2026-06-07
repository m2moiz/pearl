// Pure eye-geometry helpers — NO MediaPipe import, so they're unit-testable under node
// (faceMesh.js, which imports @mediapipe/tasks-vision, re-uses these). See eyeGeom.test.mjs.

// MediaPipe FaceMesh iris-center landmark indices (subject's-perspective labels).
export const RIGHT_IRIS = 468
export const LEFT_IRIS = 473

// Euclidean distance (in normalized x,y screen space) between the two iris centers.
// This is SCALE-ROBUST: as the phone approaches the face the irises spread apart in the
// frame, so interOcular grows — unlike eye-box width, which is also corrupted by a lid
// pull. Measured WHILE both irises are visible (i.e. during the lock); the approach
// tracker latches it. Returns 0 for degenerate input (consumers compare growth).
export function interOcular(landmarks) {
  if (!landmarks || landmarks.length <= LEFT_IRIS) return 0
  const a = landmarks[RIGHT_IRIS]
  const b = landmarks[LEFT_IRIS]
  if (!a || !b) return 0
  const dx = a.x - b.x
  const dy = a.y - b.y
  return Math.sqrt(dx * dx + dy * dy)
}

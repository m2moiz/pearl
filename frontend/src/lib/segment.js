// MediaPipe ImageSegmenter loader for the "blur the background, keep the person sharp" reveal
// that plays once the Face-ID scan completes (see BackgroundBlurOverlay.jsx). Uses the
// self-hosted selfie segmentation model under /public/mediapipe (provisioned by
// scripts/setup-mediapipe.mjs) so a live demo never depends on a CDN / conference wifi.
//
// Produces NO hemoglobin value — it is a presentation effect only.

import { ImageSegmenter, FilesetResolver } from '@mediapipe/tasks-vision'

let _segmenterPromise = null

// Singleton — creating the graph is expensive; reuse across mounts (never .close() it).
export function getImageSegmenter() {
  if (_segmenterPromise) return _segmenterPromise
  _segmenterPromise = (async () => {
    const fileset = await FilesetResolver.forVisionTasks('/mediapipe/wasm')
    return ImageSegmenter.createFromOptions(fileset, {
      baseOptions: {
        modelAssetPath: '/mediapipe/selfie_segmenter.tflite',
        delegate: 'GPU', // falls back to CPU/WASM-SIMD automatically
      },
      runningMode: 'VIDEO',
      outputConfidenceMasks: true, // confidenceMasks[0] = per-pixel foreground (person) probability
      outputCategoryMask: false,
    })
  })().catch((err) => {
    _segmenterPromise = null // allow retry on next mount
    throw err
  })
  return _segmenterPromise
}

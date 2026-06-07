// Provisions the self-hosted MediaPipe assets the live face-mesh overlay needs:
//   public/mediapipe/wasm/*          (copied from the installed @mediapipe/tasks-vision)
//   public/mediapipe/face_landmarker.task  (downloaded once; ~3.6 MB float16 model)
//
// These are reproducible runtime artifacts (~36 MB), so they're gitignored rather than
// committed. This runs automatically on `npm install` (postinstall) and is idempotent.
// It NEVER fails the install: if the model download can't complete (offline/CI), it warns
// with the manual command and exits 0 — the WASM copy is what actually requires node_modules.

import { cpSync, existsSync, mkdirSync, writeFileSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const wasmSrc = resolve(root, 'node_modules/@mediapipe/tasks-vision/wasm')
const wasmDst = resolve(root, 'public/mediapipe/wasm')
const FACE_MODEL = {
  path: resolve(root, 'public/mediapipe/face_landmarker.task'),
  url: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
  label: 'face_landmarker.task (~3.6 MB)',
  minBytes: 1_000_000,
}
// Selfie segmentation model — drives the "blur the background, keep the person sharp" reveal
// once the Face-ID scan completes (see BackgroundBlurOverlay.jsx). Small (~250 KB float16).
const SEG_MODEL = {
  path: resolve(root, 'public/mediapipe/selfie_segmenter.tflite'),
  url: 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite',
  label: 'selfie_segmenter.tflite (~250 KB)',
  minBytes: 100_000,
}
// Hand-landmark model — Stage 2 of detection: locate the finger pulling the lower eyelid so the
// conjunctiva ROI lands on the EYE being examined (not the other, open eye). ~7.5 MB float16.
const HAND_MODEL = {
  path: resolve(root, 'public/mediapipe/hand_landmarker.task'),
  url: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
  label: 'hand_landmarker.task (~7.5 MB)',
  minBytes: 1_000_000,
}

function log(msg) {
  console.log(`[setup-mediapipe] ${msg}`)
}

// 1. Copy the WASM runtime from the installed package.
if (existsSync(wasmSrc)) {
  mkdirSync(wasmDst, { recursive: true })
  cpSync(wasmSrc, wasmDst, { recursive: true })
  log(`copied WASM -> public/mediapipe/wasm`)
} else {
  log(`WARN: ${wasmSrc} not found — run \`npm install\` first (skipping WASM copy).`)
}

// 2. Download each model once (skip if already present and non-empty). Never fail the
//    install: if a download can't complete (offline/CI) it warns with the manual command
//    and the matching feature just stays inactive until the file is fetched.
async function ensureModel({ path, url, label, minBytes }) {
  if (existsSync(path) && statSync(path).size > minBytes) {
    log(`${label} already present — skipping download.`)
    return
  }
  try {
    log(`downloading ${label}…`)
    const res = await fetch(url)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const buf = Buffer.from(await res.arrayBuffer())
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, buf)
    log(`saved ${label} (${(buf.length / 1e6).toFixed(2)} MB).`)
  } catch (err) {
    log(`WARN: could not download ${label} (${err.message}). Fetch it manually with:`)
    log(`  curl -L -o "${path.replace(root + '/', '')}" "${url}"`)
  }
}

await ensureModel(FACE_MODEL)
await ensureModel(SEG_MODEL)
await ensureModel(HAND_MODEL)

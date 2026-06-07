// Provisions the self-hosted model the scan-complete "reveal" needs for RVM matting:
//   public/models/rvm_mobilenetv3_fp32.onnx  (~14 MB, downloaded once)
//
// RVM (RobustVideoMatting, MobileNetV3) produces a soft alpha matte of the person so the
// reveal can blur+desaturate the background with hair-accurate edges (see BackgroundBlurOverlay.jsx).
// The model is a reproducible runtime artifact, so it's gitignored rather than committed, and
// provisioned on `npm install` (postinstall). Idempotent. NEVER fails the install: if the
// download can't complete (offline/CI) it warns with the manual command and exits 0 — the
// reveal then falls back to the MediaPipe selfie segmenter at runtime.
//
// NOTE: the onnxruntime-web WASM runtime is NOT copied here — Vite bundles it from the npm
// package automatically (dev: served from node_modules; build: emitted to dist/assets), so the
// model engine (lib/rvmMatte.js) leaves ort.env.wasm.wasmPaths at its default.

import { existsSync, mkdirSync, writeFileSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
// Community-hosted ONNX of the official RVM MobileNetV3 weights (fp32, opset 12).
const RVM_MODEL = {
  path: resolve(root, 'public/models/rvm_mobilenetv3_fp32.onnx'),
  url: 'https://huggingface.co/eafish/web-onnx/resolve/main/rvm_mobilenetv3_fp32.onnx',
  label: 'rvm_mobilenetv3_fp32.onnx (~14 MB)',
  minBytes: 5_000_000,
}

function log(msg) {
  console.log(`[setup-models] ${msg}`)
}

// Download the RVM model once (skip if already present and non-empty).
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
    if (buf.length < minBytes) throw new Error(`too small (${buf.length} bytes) — likely an error page`)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, buf)
    log(`saved ${label} (${(buf.length / 1e6).toFixed(2)} MB).`)
  } catch (err) {
    log(`WARN: could not download ${label} (${err.message}). Fetch it manually with:`)
    log(`  curl -L -o "${path.replace(root + '/', '')}" "${url}"`)
  }
}

await ensureModel(RVM_MODEL)

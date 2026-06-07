// RobustVideoMatting (RVM, MobileNetV3) engine for the scan-complete "reveal" — produces a
// soft alpha matte of the person so the background can be blurred + desaturated with
// hair-accurate edges (see BackgroundBlurOverlay.jsx). Presentation only — NO hemoglobin value.
//
// Runs onnxruntime-web with the SELF-HOSTED model + wasm under /public (no runtime CDN).
//
// Hard-won facts (measured in-browser, see .planning/MATTING-DESIGN.md / scripts/matte-smoke.mjs):
//   • EP = 'wasm' ONLY. The onnxruntime-web WebGPU EP returns a BROKEN matte for this model
//     (near-empty, banding). WASM is correct (clean soft silhouette).
//   • numThreads = 1 (extra threads don't speed RVM up here, and avoid COOP/COEP headers).
//   • proxy = true so inference runs in a worker and never janks the 60fps compositing.
//   • Input: longest side 192px (snapped to /16), downsample_ratio = 1.0 → ~12 fps, good matte.
//   • Model I/O: src[1,3,H,W] RGB 0..1, r1i..r4i (zero-init [1,1,1,1]), downsample_ratio rank-1 [1];
//     outputs fgr, pha[1,1,H,W] (alpha), r1o..r4o (recurrent states fed back each frame).

import * as ort from 'onnxruntime-web'

const MODEL_URL = '/models/rvm_mobilenetv3_fp32.onnx'
// Longest side fed to RVM. 128 ≈ 38 ms/26 fps (vs 192 ≈ 82 ms/12 fps) — the matte updates ~2x
// faster, which roughly halves how far it trails the live 60fps video during motion. Quality is
// still good (measured center ~0.85); the grow+feather remap in BackgroundBlurOverlay firms it up.
// Longest side fed to RVM. 128 ≈ 38 ms / 26 fps (vs 192 ≈ 82 ms / 12 fps). Absolute matte lag is
// similar at either size (it's dominated by RVM's temporal smoothing, not inference time), but the
// higher update rate at 128 reads as noticeably more responsive. The coarser edge that comes with
// 128 is cleaned up by the solidify+feather matte treatment in BackgroundBlurOverlay.
const MATTE_DIM = 128
const DOWNSAMPLE = 1.0 // for a small input, don't downsample further

let _enginePromise = null

// Singleton — session creation is expensive; reuse across mounts (never dispose).
export function getMatteEngine() {
  if (_enginePromise) return _enginePromise
  _enginePromise = (async () => {
    // NOTE: don't set ort.env.wasm.wasmPaths to a /public path — vite intercepts ORT's
    // dynamic import of the wasm glue (.mjs) and appends ?import, which 404s. Letting ORT
    // resolve the glue relative to its own node_modules location lets vite serve it as a
    // module (dev) and bundle it (build). onnxruntime-web is excluded from optimizeDeps.
    ort.env.wasm.numThreads = 1
    ort.env.wasm.proxy = true // run inference in a worker so it never janks 60fps compositing
    const session = await ort.InferenceSession.create(MODEL_URL, { executionProviders: ['wasm'] })
    return new MatteEngine(session)
  })().catch((err) => {
    _enginePromise = null // allow retry / fallback to MediaPipe on next mount
    throw err
  })
  return _enginePromise
}

const snap16 = (n) => Math.max(16, Math.round(n / 16) * 16)
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v)

class MatteEngine {
  constructor(session) {
    this.session = session
    this.backend = 'wasm'
    this._work = document.createElement('canvas')
    this._wctx = this._work.getContext('2d', { willReadFrequently: true })
    this._states = zeroStates()
    this._inFlight = false
    this._latest = null // { alpha: Float32Array (0..1), w, h }
    this._lo = 0 // temporally-smoothed luma low/high bounds for auto-contrast preprocessing
    this._hi = 255
  }

  // Zero the recurrent memory — call on each fresh reveal activation so a new session
  // doesn't inherit the previous subject's temporal state.
  reset() {
    this._states = zeroStates()
    this._latest = null
    this._inFlight = false
    this._lo = 0
    this._hi = 255
  }

  // Most recent matte, or null until the first inference resolves.
  getLatest() {
    return this._latest
  }

  // Kick one inference if none is in flight (non-blocking). Updates getLatest() on resolve.
  // Keeping a single in-flight call preserves the recurrent-state ordering.
  request(source, vidW, vidH) {
    if (this._inFlight || !vidW || !vidH) return
    let w, h
    if (vidW >= vidH) {
      w = MATTE_DIM
      h = snap16((MATTE_DIM * vidH) / vidW)
    } else {
      h = MATTE_DIM
      w = snap16((MATTE_DIM * vidW) / vidH)
    }
    if (this._work.width !== w || this._work.height !== h) {
      this._work.width = w
      this._work.height = h
    }
    this._wctx.drawImage(source, 0, 0, w, h)
    const d = this._wctx.getImageData(0, 0, w, h).data
    const plane = w * h
    const chw = new Float32Array(3 * plane) // RVM wants planar RGB (CHW), 0..1

    // Preprocess: per-frame auto-contrast (temporally smoothed). Harsh overhead glare makes the
    // camera's auto-exposure wash the frame to a low-contrast grey, which collapses the matte;
    // stretching the 2nd..98th luma percentiles back to full range restores the gradient RVM
    // needs. (Truly clipped highlights can't be recovered — this helps the low-contrast collapse,
    // not pure white-out.) The bounds are EMA-smoothed so the input distribution doesn't jolt
    // RVM's recurrent state frame-to-frame (which would add flicker).
    const hist = new Uint32Array(256)
    for (let i = 0; i < plane; i++) {
      hist[(d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114) | 0]++
    }
    const pct = plane * 0.02
    let lo = 0
    let hi = 255
    let acc = 0
    for (let b = 0; b < 256; b++) { acc += hist[b]; if (acc >= pct) { lo = b; break } }
    acc = 0
    for (let b = 255; b >= 0; b--) { acc += hist[b]; if (acc >= pct) { hi = b; break } }
    if (hi - lo < 16) hi = lo + 16 // don't over-stretch a near-flat frame
    this._lo = this._lo * 0.8 + lo * 0.2
    this._hi = this._hi * 0.8 + hi * 0.2
    const loB = this._lo
    const range = Math.max(1, this._hi - this._lo)
    for (let i = 0; i < plane; i++) {
      const o = i * 4
      chw[i] = clamp01((d[o] - loB) / range)
      chw[plane + i] = clamp01((d[o + 1] - loB) / range)
      chw[2 * plane + i] = clamp01((d[o + 2] - loB) / range)
    }
    const src = new ort.Tensor('float32', chw, [1, 3, h, w])
    const dr = new ort.Tensor('float32', new Float32Array([DOWNSAMPLE]), [1])
    this._inFlight = true
    this.session
      .run({ src, ...this._states, downsample_ratio: dr })
      .then((res) => {
        const pha = res.pha
        this._latest = { alpha: pha.data, w: pha.dims[3], h: pha.dims[2] }
        this._states = { r1i: res.r1o, r2i: res.r2o, r3i: res.r3o, r4i: res.r4o }
      })
      .catch(() => {
        // drop this frame; keep the previous matte and recurrent state
      })
      .finally(() => {
        this._inFlight = false
      })
  }
}

function zeroStates() {
  const z = () => new ort.Tensor('float32', new Float32Array([0]), [1, 1, 1, 1])
  return { r1i: z(), r2i: z(), r3i: z(), r4i: z() }
}

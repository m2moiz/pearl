import { useEffect, useRef } from 'react'
import { getMatteEngine } from '../lib/rvmMatte.js'
import { getImageSegmenter } from '../lib/segment.js'

// Stage-1 "reveal": once the Face-ID scan completes, matte the person from the background and
// render a softly blurred + desaturated background with the person kept sharp and in color, plus
// an Apple-Intelligence gradient rim-glow tracing their silhouette — a "the AI has locked onto
// you" moment. Sits BETWEEN the live <video> and the FaceMeshOverlay ring (z-10); the scan
// ring/dots/checkmark fade out over it once complete. Produces NO hemoglobin value.
//
// Matte source: RobustVideoMatting (RVM, soft alpha, hair-accurate) via onnxruntime-web/WASM
// (lib/rvmMatte.js, worker-proxied so it never janks compositing). Falls back to the MediaPipe
// selfie segmenter (lib/segment.js) if RVM can't load.
//
// Compositing is done with STACKED LAYERS whose blur/desaturate use CSS `filter` on the canvas
// ELEMENTS — NOT `ctx.filter`, which Safari does not support (the previous single-canvas version
// rendered nothing in Safari). Layer order (bottom→top): blurred+desaturated bg · rim glow
// (screen-blended, its interior hidden by the person on top → only the halo shows) · sharp
// person · vignette. The whole group crossfades in via the root element's opacity.

const FADE_MS = 400 // crossfade the whole effect in over the raw video (avoids a hard pop)
const REVEAL_MS = 1600 // cinematic "settle": bg rack-focuses + desaturates + vignette eases in

// Defaults for the live-tunable knobs (window.__pearlSeg, dev only).
const BLUR_PX = 16 // END background bokeh radius (rack-focus ramps blur up to this)
const BLUR_START = 4 // START blur — the rack-focus pulls from here to BLUR_PX over the reveal
const SATURATE = 0.0 // END background saturation; ramps 1 -> this (0 = fully greyscale)
const BRIGHTNESS = 0.88 // END background dim so the sharp, in-color subject stands out
const VIGNETTE = 0.4 // edge-darkening strength, eased in with the reveal (frames the subject)
const RIM_PX = 14 // width of the Apple-Intelligence glow halo hugging the silhouette
const GLOW_ALPHA = 0.85 // rim-glow intensity

// Matte refinement (see buildMatte). EMA_K = how much of the previous matte to keep each update
// (higher = steadier but laggier). SS_LO/HI = smoothstep solidify ramp. REFINE_LONG = resolution
// the guided filter runs at. GF_R/GF_EPS = guided-filter radius / edge-sensitivity (smaller eps =
// follows image edges harder = crisper hair, but noisier; ~0.003–0.008 is the sweet spot).
const EMA_K = 0.4
// SS_LO low so RVM's soft hair gradient (low-confidence crown / flyaways) is kept, not eroded —
// fixes the "matte cuts inside the hair" miss seen in both lighting conditions.
const SS_LO = 0.05
const SS_HI = 0.5
const REFINE_LONG = 320
const GF_R = 4
const GF_EPS = 0.006

const CAP_MS = 12000 // dev auto-capture: max length of one reveal clip before it's flushed

// Apple-Intelligence palette — soft, vibrant hues the rim glow flows through to read as "AI".
const AI_PALETTE = [
  [188, 130, 243], // purple
  [245, 185, 234], // pink
  [141, 159, 255], // blue
  [120, 205, 230], // teal
  [255, 150, 180], // rose
]

export default function BackgroundBlurOverlay({ videoRef, active }) {
  const rootRef = useRef(null)
  const bgRef = useRef(null) // raw video, CSS-filtered to blur+desaturate (the background)
  const glowRef = useRef(null) // tinted silhouette, CSS-blurred, screen-blended (rim glow)
  const personRef = useRef(null) // raw video cut to the matte (sharp, in-color subject)
  const vigRef = useRef(null) // CSS radial-gradient vignette

  const rafRef = useRef(0)
  const matteSrcRef = useRef(null) // { request, getLatest, reset, kind }
  const mountedRef = useRef(true)
  const activeRef = useRef(active)

  const matteCanvasRef = useRef(null) // refined matte (white RGB, soft alpha) at refine res
  const lastAlphaRef = useRef(null) // identity of the last coarse matte built (skip rebuild if same)
  const emaRef = useRef(null) // temporal EMA of the coarse alpha (flicker reduction)
  const smallCanvasRef = useRef(null) // coarse-matte canvas (mw x mh) for bilinear upscale
  const pCanvasRef = useRef(null) // upscaled matte (refine res) — guided-filter input
  const guideCanvasRef = useRef(null) // current-frame luma (refine res) — guided-filter guide
  const activatedAtRef = useRef(0) // performance.now() when the first matte became available
  const haveMatteRef = useRef(false)

  // DEV-only auto-capture of the reveal (no UI, no prompt) — records the composite and POSTs it to
  // the dev server so it can be reviewed/debugged hands-free.
  const capCanvasRef = useRef(null) // offscreen single-canvas composite for captureStream
  const capBlurRef = useRef(null) // small canvas for manual (Safari-safe) background blur (step 1)
  const capBlur2Ref = useRef(null) // small canvas (step 2 of the pyramid downscale)
  const capGlowRef = useRef(null) // small canvas for manual glow blur
  const recRef = useRef(null) // active MediaRecorder, or null
  const capStartRef = useRef(0) // performance.now() when the current clip started
  const capStateRef = useRef('idle') // 'idle' | 'recording' | 'done' (per reveal activation)

  useEffect(() => {
    activeRef.current = active
  }, [active])

  useEffect(() => {
    mountedRef.current = true
    const video = videoRef?.current
    if (!rootRef.current || !video) return undefined

    // Preload the matte engine during the scan so the reveal is instant on completion.
    // RVM first; fall back to the MediaPipe selfie segmenter if it can't load.
    let cancelled = false
    getMatteEngine()
      .then((engine) => {
        if (!cancelled) matteSrcRef.current = engine // already has request/getLatest/reset
      })
      .catch(() =>
        getImageSegmenter()
          .then((seg) => {
            if (!cancelled) matteSrcRef.current = makeMediapipeSource(seg)
          })
          .catch(() => {
            // No matte source at all — canvas stays clear, raw video shows. Flow unaffected.
          })
      )

    rafRef.current = requestAnimationFrame(loop)

    return () => {
      cancelled = true
      mountedRef.current = false
      cancelAnimationFrame(rafRef.current)
      rafRef.current = 0
      matteSrcRef.current?.reset?.()
      haveMatteRef.current = false
      activatedAtRef.current = 0
      if (recRef.current) stopCapture() // flush any in-progress capture on unmount
      capStateRef.current = 'idle'
      clearLayers()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoRef])

  function clearLayers() {
    for (const ref of [bgRef, glowRef, personRef]) {
      const c = ref.current
      if (c) c.getContext('2d')?.clearRect(0, 0, c.width, c.height)
    }
    if (rootRef.current) rootRef.current.style.opacity = '0'
  }

  // Dev-only live knobs (browser console).
  function knobs() {
    const d = {
      blurPx: BLUR_PX,
      saturate: SATURATE,
      brightness: BRIGHTNESS,
      vignette: VIGNETTE,
      rimPx: RIM_PX,
      glowAlpha: GLOW_ALPHA,
    }
    if (import.meta.env.DEV && typeof window !== 'undefined' && window.__pearlSeg) {
      const t = window.__pearlSeg
      for (const k of Object.keys(d)) if (typeof t[k] === 'number') d[k] = t[k]
    }
    return d
  }

  function ensureSize(canvas, w, h) {
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
    }
  }

  function loop() {
    if (!mountedRef.current) return
    rafRef.current = requestAnimationFrame(loop)

    const root = rootRef.current
    const video = videoRef?.current
    const bg = bgRef.current
    const glow = glowRef.current
    const person = personRef.current
    if (!root || !video || !bg || !glow || !person) return

    const forced = import.meta.env.DEV && typeof window !== 'undefined' && !!window.__pearlForceReveal
    if (!activeRef.current && !forced) {
      if (activatedAtRef.current) {
        activatedAtRef.current = 0
        haveMatteRef.current = false
        matteSrcRef.current?.reset?.()
        clearLayers()
      }
      if (recRef.current) stopCapture() // reveal ended -> flush the clip
      capStateRef.current = 'idle' // re-arm for the next activation
      return
    }

    const vidW = video.videoWidth
    const vidH = video.videoHeight
    if (!vidW || !vidH) return

    const rect = bg.getBoundingClientRect()
    const boxW = rect.width || bg.clientWidth
    const boxH = rect.height || bg.clientHeight
    if (!boxW || !boxH) return
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const W = Math.round(boxW * dpr)
    const H = Math.round(boxH * dpr)
    ensureSize(bg, W, H)
    ensureSize(glow, W, H)
    ensureSize(person, W, H)

    const src = matteSrcRef.current
    if (!src) return // matte source not ready — stay clear (raw video visible)

    // Kick a matte inference (RVM = worker, non-blocking & single-in-flight; MediaPipe = sync).
    src.request(video, vidW, vidH)
    const matte = src.getLatest()
    if (!matte) return // no matte yet — keep raw video showing

    if (!activatedAtRef.current) activatedAtRef.current = performance.now()
    haveMatteRef.current = true
    const now = performance.now()
    const since = now - activatedAtRef.current
    const fade = Math.min(1, since / FADE_MS)
    const reveal = easeOutCubic(Math.min(1, since / REVEAL_MS))
    const flash = Math.exp(-since / 300) // one-shot "locked on" beat
    const k = knobs()

    // object-cover crop mapping: the whole video frame -> the layer rect (device px).
    const scale = Math.max(W / vidW, H / vidH)
    const dispW = vidW * scale
    const dispH = vidH * scale
    const dx = (W - dispW) / 2
    const dy = (H - dispH) / 2

    // Build the refined matte canvas (EMA + solidify + guided-filter against the live frame).
    const m = buildMatte(matte, video)

    // 1) Background layer: raw video, blurred + desaturated + dimmed via CSS filter on the ELEMENT
    //    (Safari-safe; no ctx.filter). All three interpolate from neutral -> target over the reveal.
    const sat = 1 + (k.saturate - 1) * reveal
    const bgBlur = BLUR_START + (k.blurPx - BLUR_START) * reveal
    const bright = 1 + (k.brightness - 1) * reveal
    const bctx = bg.getContext('2d')
    bctx.clearRect(0, 0, W, H)
    bctx.drawImage(video, dx, dy, dispW, dispH)
    bg.style.filter = `blur(${bgBlur.toFixed(2)}px) saturate(${sat.toFixed(3)}) brightness(${bright.toFixed(3)})`

    // 2) Rim glow: the matte silhouette tinted with the flowing AI gradient, CSS-blurred into a
    //    halo and screen-blended over the bg. The sharp person (layer 3) covers the interior, so
    //    only the halo bleeding past the silhouette edge shows -> an edge rim-glow.
    const breathe = 0.7 + 0.3 * Math.sin(now / 650)
    const glowLevel = Math.min(1, k.glowAlpha * (reveal * breathe + flash * 0.8))
    const gctx = glow.getContext('2d')
    gctx.clearRect(0, 0, W, H)
    gctx.globalCompositeOperation = 'source-over'
    gctx.drawImage(m, dx, dy, dispW, dispH) // silhouette alpha
    gctx.globalCompositeOperation = 'source-in'
    gctx.fillStyle = aiGradient(gctx, W, H, now)
    gctx.fillRect(0, 0, W, H)
    gctx.globalCompositeOperation = 'source-over'
    glow.style.filter = `blur(${k.rimPx}px)`
    glow.style.opacity = glowLevel.toFixed(3)

    // 3) Person: raw video cut to the (soft) matte -> sharp, full-color subject. No filter.
    const pctx = person.getContext('2d')
    pctx.clearRect(0, 0, W, H)
    pctx.drawImage(video, dx, dy, dispW, dispH)
    pctx.globalCompositeOperation = 'destination-in'
    pctx.drawImage(m, dx, dy, dispW, dispH)
    pctx.globalCompositeOperation = 'source-over'

    // 4) Vignette: a soft radial edge-darkening eased in with the reveal (frames the subject).
    if (vigRef.current) {
      vigRef.current.style.background =
        'radial-gradient(ellipse at center, rgba(0,0,0,0) 42%, rgba(0,0,0,1) 100%)'
      vigRef.current.style.opacity = (k.vignette * reveal).toFixed(3)
    }

    // 5) Crossfade the whole group in over the raw <video> underneath.
    root.style.opacity = fade.toFixed(3)

    // 6) DEV-only auto-capture: reconstruct the composite into one offscreen canvas (ctx.filter is
    //    fine here — dev/Chromium only) and record it via captureStream (no gesture / no prompt).
    //    One clip per reveal activation, flushed to the dev server after CAP_MS.
    if (import.meta.env.DEV && capStateRef.current !== 'done') {
      const cap = ensureWork(capCanvasRef, W, H)
      const cx = cap.getContext('2d')
      cx.clearRect(0, 0, W, H)
      cx.imageSmoothingEnabled = true
      // bg: manual blur (downscale->upscale; ctx.filter is a no-op in Safari) + desaturate + dim.
      const ds = Math.max(4, Math.round(bgBlur))
      const w1 = Math.max(1, Math.round(W / 4))
      const h1 = Math.max(1, Math.round(H / 4))
      const s1 = ensureWork(capBlurRef, w1, h1)
      const c1 = s1.getContext('2d')
      c1.imageSmoothingEnabled = true
      c1.clearRect(0, 0, w1, h1)
      c1.drawImage(video, dx / 4, dy / 4, dispW / 4, dispH / 4)
      const w2 = Math.max(1, Math.round(W / ds))
      const h2 = Math.max(1, Math.round(H / ds))
      const s2 = ensureWork(capBlur2Ref, w2, h2)
      const c2 = s2.getContext('2d')
      c2.imageSmoothingEnabled = true
      c2.clearRect(0, 0, w2, h2)
      c2.drawImage(s1, 0, 0, w2, h2) // 2nd downscale step -> smoother (pyramid) than one big jump
      cx.drawImage(s2, 0, 0, W, H)
      if (sat < 1) {
        cx.save()
        cx.globalCompositeOperation = 'saturation' // grey source -> destination loses saturation
        cx.globalAlpha = Math.min(1, 1 - sat)
        cx.fillStyle = 'hsl(0,0%,50%)'
        cx.fillRect(0, 0, W, H)
        cx.restore()
      }
      if (bright < 1) {
        cx.save()
        cx.globalAlpha = Math.min(1, 1 - bright)
        cx.fillStyle = '#000'
        cx.fillRect(0, 0, W, H)
        cx.restore()
      }
      // glow: manual-blur the silhouette, screen-blend (no ctx.filter).
      if (glowLevel > 0.01) {
        const gw = Math.max(1, Math.round(W / 12))
        const gh = Math.max(1, Math.round(H / 12))
        const gs = ensureWork(capGlowRef, gw, gh)
        const gctx = gs.getContext('2d')
        gctx.imageSmoothingEnabled = true
        gctx.clearRect(0, 0, gw, gh)
        gctx.drawImage(glow, 0, 0, gw, gh)
        cx.save()
        cx.globalCompositeOperation = 'screen'
        cx.globalAlpha = glowLevel
        cx.drawImage(gs, 0, 0, W, H)
        cx.restore()
      }
      // person: sharp matte-cut bitmap — no filter needed.
      cx.drawImage(person, 0, 0)
      if (k.vignette > 0) {
        const r0 = Math.min(W, H) * 0.32
        const r1 = Math.max(W, H) * 0.72
        const vig = cx.createRadialGradient(W / 2, H / 2, r0, W / 2, H / 2, r1)
        vig.addColorStop(0, 'rgba(0,0,0,0)')
        vig.addColorStop(1, `rgba(0,0,0,${(k.vignette * reveal).toFixed(3)})`)
        cx.fillStyle = vig
        cx.fillRect(0, 0, W, H)
      }
      if (capStateRef.current === 'idle') startCapture(cap)
      else if (now - capStartRef.current > CAP_MS) {
        stopCapture()
        capStateRef.current = 'done'
      }
    }
  }

  // ── DEV auto-capture helpers ───────────────────────────────────────────────
  function pickMime() {
    const opts = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
    return opts.find((t) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported?.(t)) || ''
  }
  function startCapture(canvas) {
    try {
      const stream = canvas.captureStream(30)
      const mime = pickMime()
      const rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream)
      const chunks = []
      rec.ondataavailable = (e) => {
        if (e.data && e.data.size) chunks.push(e.data)
      }
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop())
        postCapture(new Blob(chunks, { type: rec.mimeType || 'video/webm' }))
      }
      rec.start()
      recRef.current = rec
      capStartRef.current = performance.now()
      capStateRef.current = 'recording'
    } catch {
      capStateRef.current = 'done' // recording unavailable — don't retry this session
    }
  }
  function stopCapture() {
    const rec = recRef.current
    recRef.current = null
    try {
      if (rec && rec.state !== 'inactive') rec.stop()
    } catch {
      /* already stopped */
    }
  }
  function postCapture(blob) {
    try {
      fetch('/__reveal-capture', { method: 'POST', headers: { 'Content-Type': blob.type || 'video/webm' }, body: blob }).catch(() => {})
    } catch {
      /* dev endpoint absent (prod build / no server) — ignore */
    }
  }

  // Build the offscreen matte canvas from a { alpha, w, h } coarse matte + the current video.
  // Rebuilt only when a new coarse matte arrives (cached on alpha identity), so the work runs at
  // the matte update rate (~26fps), not every 60fps composite frame. Three steps turn RVM's coarse
  // 128px matte into a clean, detailed, stable cutout — addressing the three live gripes:
  //   1. TEMPORAL EMA on the coarse alpha -> steadies the region frame-to-frame (less flicker).
  //   2. smoothstep SOLIDIFY -> opaque subject (RVM's interior is only ~0.85, which would let the
  //      blurred bg bleed through), with a soft edge ramp.
  //   3. GUIDED FILTER the upscaled matte against the CURRENT frame's luma -> snaps the boundary to
  //      the real image edges. Recovers hair/cheek detail the 128px matte lacks, and because the
  //      guide is the *current* frame it pulls the (slightly lagged) boundary onto where you are
  //      now -> much less "cuts off when I turn".
  function buildMatte(matte, video) {
    if (lastAlphaRef.current === matte.alpha && matteCanvasRef.current) {
      return matteCanvasRef.current // same coarse matte — reuse the refined result
    }
    lastAlphaRef.current = matte.alpha
    const mw = matte.w
    const mh = matte.h

    // 1) temporal EMA (only advances on a new coarse matte).
    let ema = emaRef.current
    if (!ema || ema.length !== matte.alpha.length) {
      ema = new Float32Array(matte.alpha)
    } else {
      for (let i = 0; i < ema.length; i++) ema[i] = ema[i] * EMA_K + matte.alpha[i] * (1 - EMA_K)
    }
    emaRef.current = ema

    // 2) smoothstep solidify the interior, keep a soft edge ramp.
    const span = SS_HI - SS_LO
    const solid = new Float32Array(ema.length)
    for (let i = 0; i < ema.length; i++) {
      let t = (ema[i] - SS_LO) / span
      t = t < 0 ? 0 : t > 1 ? 1 : t
      solid[i] = t * t * (3 - 2 * t)
    }

    // refine dimensions (preserve aspect, longest side = REFINE_LONG).
    const s = REFINE_LONG / Math.max(mw, mh)
    const rw = Math.max(1, Math.round(mw * s))
    const rh = Math.max(1, Math.round(mh * s))

    // 3a) upscale `solid` (mw x mh) -> p (rw x rh) with bilinear smoothing.
    const small = ensureWork(smallCanvasRef, mw, mh)
    const sctx = small.getContext('2d')
    const simg = sctx.createImageData(mw, mh)
    for (let i = 0; i < solid.length; i++) {
      const v = Math.round(solid[i] * 255)
      simg.data[i * 4] = v
      simg.data[i * 4 + 1] = v
      simg.data[i * 4 + 2] = v
      simg.data[i * 4 + 3] = 255
    }
    sctx.putImageData(simg, 0, 0)
    const pcan = ensureWork(pCanvasRef, rw, rh)
    const pctx = pcan.getContext('2d', { willReadFrequently: true })
    pctx.imageSmoothingEnabled = true
    pctx.imageSmoothingQuality = 'high'
    pctx.clearRect(0, 0, rw, rh)
    pctx.drawImage(small, 0, 0, rw, rh)
    const pdata = pctx.getImageData(0, 0, rw, rh).data
    const N = rw * rh
    const p = new Float32Array(N)
    for (let i = 0; i < N; i++) p[i] = pdata[i * 4] / 255

    // 3b) guide = current frame luma at refine res.
    const guide = ensureWork(guideCanvasRef, rw, rh)
    const gctx = guide.getContext('2d', { willReadFrequently: true })
    gctx.drawImage(video, 0, 0, rw, rh)
    const gdata = gctx.getImageData(0, 0, rw, rh).data
    const I = new Float32Array(N)
    for (let i = 0; i < N; i++) I[i] = (gdata[i * 4] * 0.299 + gdata[i * 4 + 1] * 0.587 + gdata[i * 4 + 2] * 0.114) / 255

    // 3c) guided-filter refine -> q.
    const q = guidedFilter(I, p, rw, rh, GF_R, GF_EPS)

    // write q as the matte canvas alpha (white RGB).
    const c = ensureWork(matteCanvasRef, rw, rh)
    const ctx = c.getContext('2d')
    const img = ctx.createImageData(rw, rh)
    for (let i = 0; i < N; i++) {
      const o = i * 4
      img.data[o] = 255
      img.data[o + 1] = 255
      img.data[o + 2] = 255
      const v = q[i]
      img.data[o + 3] = Math.round((v < 0 ? 0 : v > 1 ? 1 : v) * 255)
    }
    ctx.putImageData(img, 0, 0)
    return c
  }

  return (
    <div ref={rootRef} aria-hidden="true" className="pointer-events-none absolute inset-0 z-10" style={{ opacity: 0 }}>
      <canvas ref={bgRef} className="absolute inset-0 h-full w-full" style={{ transform: 'scaleX(-1)' }} />
      <canvas
        ref={glowRef}
        className="absolute inset-0 h-full w-full"
        style={{ transform: 'scaleX(-1)', mixBlendMode: 'screen' }}
      />
      <canvas ref={personRef} className="absolute inset-0 h-full w-full" style={{ transform: 'scaleX(-1)' }} />
      <div ref={vigRef} className="absolute inset-0" style={{ opacity: 0 }} />
    </div>
  )
}

// Create or resize an offscreen work canvas held in a ref.
function ensureWork(ref, w, h) {
  let c = ref.current
  if (!c) {
    c = document.createElement('canvas')
    ref.current = c
  }
  if (c.width !== w || c.height !== h) {
    c.width = w
    c.height = h
  }
  return c
}

// Guided filter (He et al.) — edge-preserving refinement of matte `p` guided by image `I` (both
// Float32 0..1, w x h). Snaps the soft matte to the guide's edges: recovers hair/boundary detail
// a low-res matte lacks. O(N) via box means; reuses boxBlurAlpha as the mean filter.
function guidedFilter(I, p, w, h, r, eps) {
  const N = w * h
  const mI = boxBlurAlpha(I, w, h, r)
  const mP = boxBlurAlpha(p, w, h, r)
  const Ip = new Float32Array(N)
  const II = new Float32Array(N)
  for (let i = 0; i < N; i++) {
    Ip[i] = I[i] * p[i]
    II[i] = I[i] * I[i]
  }
  const mIp = boxBlurAlpha(Ip, w, h, r)
  const mII = boxBlurAlpha(II, w, h, r)
  const A = new Float32Array(N)
  const B = new Float32Array(N)
  for (let i = 0; i < N; i++) {
    const varI = mII[i] - mI[i] * mI[i]
    const covIp = mIp[i] - mI[i] * mP[i]
    A[i] = covIp / (varI + eps)
    B[i] = mP[i] - A[i] * mI[i]
  }
  const mA = boxBlurAlpha(A, w, h, r)
  const mB = boxBlurAlpha(B, w, h, r)
  const q = new Float32Array(N)
  for (let i = 0; i < N; i++) q[i] = mA[i] * I[i] + mB[i]
  return q
}

// Separable box mean on a single-channel Float32 buffer, edge-clamped. Used both as a feather and
// as the mean filter inside guidedFilter.
function boxBlurAlpha(a, w, h, r) {
  const n = 2 * r + 1
  const clampi = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v)
  const tmp = new Float32Array(a.length)
  const out = new Float32Array(a.length)
  for (let y = 0; y < h; y++) {
    const row = y * w
    let acc = 0
    for (let x = -r; x <= r; x++) acc += a[row + clampi(x, 0, w - 1)]
    for (let x = 0; x < w; x++) {
      tmp[row + x] = acc / n
      acc += a[row + clampi(x + r + 1, 0, w - 1)] - a[row + clampi(x - r, 0, w - 1)]
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0
    for (let y = -r; y <= r; y++) acc += tmp[clampi(y, 0, h - 1) * w + x]
    for (let y = 0; y < h; y++) {
      out[y * w + x] = acc / n
      acc += tmp[clampi(y + r + 1, 0, h - 1) * w + x] - tmp[clampi(y - r, 0, h - 1) * w + x]
    }
  }
  return out
}

// MediaPipe selfie-segmenter fallback wrapped in the matte-source interface (request/getLatest/reset).
function makeMediapipeSource(seg) {
  const down = document.createElement('canvas')
  const dctx = down.getContext('2d', { willReadFrequently: true })
  let latest = null
  let lastTs = 0
  const MAXDIM = 256
  return {
    kind: 'mediapipe',
    request(video, vidW, vidH) {
      const dw = vidW >= vidH ? MAXDIM : Math.max(1, Math.round((MAXDIM * vidW) / vidH))
      const dh = vidW >= vidH ? Math.max(1, Math.round((MAXDIM * vidH) / vidW)) : MAXDIM
      if (down.width !== dw || down.height !== dh) {
        down.width = dw
        down.height = dh
      }
      dctx.drawImage(video, 0, 0, dw, dh)
      const ts = Math.max(lastTs + 1, Math.round(performance.now()))
      lastTs = ts
      try {
        const r = seg.segmentForVideo(down, ts)
        const mask = r?.confidenceMasks?.[0]
        if (mask) {
          latest = { alpha: new Float32Array(mask.getAsFloat32Array()), w: mask.width, h: mask.height }
        }
        r?.close()
      } catch {
        // bad frame — keep the previous matte
      }
    },
    getLatest() {
      return latest
    },
    reset() {
      latest = null
    },
  }
}

// Ease-out cubic — fast start, gentle settle. Gives the reveal its "decelerating into place" feel.
const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3)

// A diagonal gradient flowing through the AI palette, stops drifting over time so the rim glow shimmers.
function aiGradient(ctx, w, h, now) {
  const g = ctx.createLinearGradient(0, 0, w, h)
  const P = AI_PALETTE
  const phase = (now / 3400) % 1
  const STOPS = 6
  for (let i = 0; i <= STOPS; i++) {
    const t = i / STOPS
    const idx = (t + phase) * P.length
    const a = P[Math.floor(idx) % P.length]
    const b = P[(Math.floor(idx) + 1) % P.length]
    const f = idx - Math.floor(idx)
    const r = Math.round(a[0] + (b[0] - a[0]) * f)
    const gg = Math.round(a[1] + (b[1] - a[1]) * f)
    const bl = Math.round(a[2] + (b[2] - a[2]) * f)
    g.addColorStop(t, `rgb(${r}, ${gg}, ${bl})`)
  }
  return g
}

import { useEffect, useRef, useState } from 'react'
import AdjustableRoi from './AdjustableRoi.jsx'
import FaceMeshOverlay from './FaceMeshOverlay.jsx'
import BackgroundBlurOverlay from './BackgroundBlurOverlay.jsx'
import detectConjunctiva, { detectConjunctivaFromImageData, ellipseMask } from '../lib/detectConjunctiva.js'
import { captureQuality } from '../lib/captureQc.js'
import { getHandLandmarker, conjunctivaRegionFromHand } from '../lib/handLandmarks.js'
import { getImageFaceLandmarker, eyeRoisFromImage } from '../lib/faceMesh.js'

// Captures a lower-eyelid (palpebral conjunctiva) photo via getUserMedia (with an
// oval alignment guide) or file upload. After a photo exists, the user drags/resizes
// a ROI box over the conjunctiva; on confirm we hand back the data URL plus the box
// as integer-pixel bbox [x1,y1,x2,y2] in the image's own coordinate space.
const DEFAULT_BOX = { x: 0.28, y: 0.42, w: 0.44, h: 0.2 }

// Grow a normalized box by `frac` of its size on each side, clamped to [0,1]. Used to give
// the Stage-2 color search head-room around the Stage-1 eye box.
function expandBox(b, frac) {
  const x = Math.max(0, b.x - b.w * frac)
  const y = Math.max(0, b.y - b.h * frac)
  const w = Math.min(1 - x, b.w * (1 + 2 * frac))
  const h = Math.min(1 - y, b.h * (1 + 2 * frac))
  return { x, y, w, h }
}

function clampBox(b) {
  const x = Math.min(1, Math.max(0, b.x))
  const y = Math.min(1, Math.max(0, b.y))
  return { x, y, w: Math.min(1 - x, b.w), h: Math.min(1 - y, b.h) }
}

// Auto-capture: once the approach FSM reports a closeup (the user pulled in for the macro
// shot), require the LIVE frame to pass quality-control (sharp + not glary + well-exposed)
// continuously for this long, then grab the still automatically. This replaces ONLY the
// manual "Capture photo" tap — the human still confirms the ROI and taps "Analyze"
// (propose-never-auto-submit). Disable for threshold tuning with `window.__pearlAutoCapture = false`.
const AUTO_CAPTURE_HOLD_MS = 900
// The live frame must show a conjunctiva at least this confident before the countdown advances —
// gates capture on the EYE being shown, not on a generic sharp+bright frame (a full face).
const LIVE_DETECT_FLOOR = 0.4
// CONTINUOUS digital zoom into the eye. As the user leans in (interOcular — iris-to-iris
// distance — grows) the view magnifies SMOOTHLY and proportionally, eased every frame so it
// glides like a real lens instead of snapping. The user centers the eye they're showing, so we
// zoom into the CENTER of the square preview — center is invariant under both the selfie mirror
// (scaleX(-1)) and the object-cover crop, so the live zoom and the captured crop line up.
const ZOOM_MAX = 2.6 // magnification when fully leaned in
const ZOOM_IO_START = 0.13 // interOcular at which zoom begins (~ when 'approaching' fires)
const ZOOM_IO_FULL = 0.28 // interOcular at which zoom reaches ZOOM_MAX
const ZOOM_EASE_K = 0.12 // per-frame ease toward the target (lower = slower/smoother glide)
function autoCaptureEnabled() {
  return !(typeof window !== 'undefined' && window.__pearlAutoCapture === false)
}

// Hand-detection Stage-2 is DISABLED by default. Verified non-viable: MediaPipe HandLandmarker
// can't see the fingertip-only lid-pull gesture (0 hands on every lid-pull still, GPU+CPU). The
// default Stage-2 is per-eye redness scoring (refineRoiPerEye). Re-enable the hand path only for
// experiments: window.__pearlHandDetect = true.
function handDetectEnabled() {
  return typeof window !== 'undefined' && window.__pearlHandDetect === true
}

// Center crop region (raw, un-mirrored, normalized) that exactly matches a center scale(z)
// of the object-cover square preview, accounting for the video's aspect ratio.
function centerCropNorm(v, z) {
  if (!v || !v.videoWidth || !v.videoHeight) return { x: 0, y: 0, w: 1, h: 1 }
  const fw = Math.min(1, v.videoHeight / v.videoWidth) // raw width fraction the square shows
  const fh = Math.min(1, v.videoWidth / v.videoHeight) // raw height fraction the square shows
  const w = fw / z
  const h = fh / z
  return { x: 0.5 - w / 2, y: 0.5 - h / 2, w, h }
}

// Map a normalized box from raw-video (un-mirrored, MediaPipe model) coords into a captured
// still's coords, accounting for the zoom crop AND the horizontal selfie mirror the capture
// applies (ctx.scale(-1,1)). This seeds Stage-2's eye-region restriction from the LIVE landmark
// ROI instead of a hardcoded guess — so the redness search runs on the eye, not the whole frame
// (where it grabbed the reddest blob: lips/ear/cheek). Returns null for a missing/degenerate box,
// in which case the caller falls back to a full-still scan.
function projectBoxIntoCrop(box, crop, mirror = true) {
  if (!box || !crop || crop.w <= 0 || crop.h <= 0) return null
  const w = Math.min(1, box.w / crop.w)
  const h = Math.min(1, box.h / crop.h)
  const xIn = (box.x - crop.x) / crop.w
  const yIn = (box.y - crop.y) / crop.h
  const x = mirror ? 1 - (xIn + w) : xIn // the captured still is horizontally mirrored
  return clampBox({ x, y: yIn, w, h })
}

export default function CameraCapture({ onCapture }) {
  const videoRef = useRef(null)
  const streamRef = useRef(null)
  const previewImgRef = useRef(null)
  // Latest Stage-1 eye box (normalized, model/un-mirrored space) while a face is tracked;
  // null when no face is in frame. Used to restrict the Stage-2 search to the eye region.
  const lastEyeBoxRef = useRef(null)
  const [error, setError] = useState(null)
  const [preview, setPreview] = useState(null)
  const [ready, setReady] = useState(false)
  const [streaming, setStreaming] = useState(false)
  const [box, setBox] = useState(DEFAULT_BOX) // normalized ROI on the preview
  const [nat, setNat] = useState(null) // natural image dims {w,h}
  const [meshPhase, setMeshPhase] = useState('searching') // Stage-1 face-mesh phase
  // Stage-2 ROI proposal state: 'high' = auto-detected the conjunctiva, 'manual' = fell
  // back to DEFAULT_BOX (low/no confidence). Always a proposal — user still taps Analyze.
  const [roiSource, setRoiSource] = useState('manual')
  const [roiConfidence, setRoiConfidence] = useState(0)
  const [exposure, setExposure] = useState(0) // 0..1 lighting-quality (bad) score for the meter
  const [expDbg, setExpDbg] = useState(null) // {dk,br} picks the dark-vs-bright wording (m,t,c kept for tuning)
  const [proposedMask, setProposedMask] = useState(null) // soft pink-region matte for the editor
  const [approach, setApproach] = useState('seeking') // Stage-1→2 approach FSM stage
  // Latched "leaned in" flag driving the live zoom + background-off. Latched (not derived live
  // from `approach`) so a momentary state dip can't flicker the zoom in/out. Set true on
  // approaching/closeup, cleared only on a full reset to seeking (walk-away) or a new preview.
  const [zoomed, setZoomed] = useState(false)
  const [captureProgress, setCaptureProgress] = useState(0) // hold-steady countdown 0..1
  const [holdHint, setHoldHint] = useState('') // QC coaching shown during auto-capture
  const roiReqRef = useRef(0) // bumped on every new/cleared preview; a stale async Stage-2 proposal bails if it changed
  const [editZoom, setEditZoom] = useState(1) // editor magnification for fine ROI adjustment
  const [editOrigin, setEditOrigin] = useState({ x: 0.5, y: 0.5 }) // zoom transform-origin (frozen between steps)
  const lastRawEyeBoxRef = useRef(null) // raw eye box (for an optional Phase-2 zoom crop)
  const previewRef = useRef(null) // latest preview, readable inside the rAF auto-capture loop
  const autoRef = useRef({ running: false, raf: 0, passStart: 0, bestBlur: 0, canvas: null })
  const lastIoRef = useRef(0) // latest interOcular (drives the continuous zoom)
  const zoomRef = useRef(1) // current applied zoom (eased) — read by capture()/gradeFrame()
  const meshPhaseRef = useRef('searching') // mirror of meshPhase, for the rAF zoom loop
  const zoomedRef = useRef(false) // mirror of `zoomed`, for the rAF zoom loop

  // Acquire the camera once.
  useEffect(() => {
    let cancelled = false
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('no-camera')
      return
    }
    navigator.mediaDevices
      .getUserMedia({
        video: { facingMode: 'user', width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false,
      })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop())
          return
        }
        streamRef.current = stream
        setStreaming(true)
      })
      .catch(() => setError('blocked'))
    return () => {
      cancelled = true
      stopStream()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Preload the Stage-2 model during the scan so the first capture's pass is instant. Per-eye
  // (image face landmarker) is the default; the hand model only when explicitly re-enabled.
  useEffect(() => {
    getImageFaceLandmarker().catch(() => {}) // best-effort; per-eye falls back gracefully
    if (handDetectEnabled()) getHandLandmarker().catch(() => {})
  }, [])

  // Auto-zoom the editor toward the detected ROI when a proposal lands, so the box is large and
  // easy to fine-tune. Fires on the manual→high transition (a detection), not on user drags.
  useEffect(() => {
    if (preview && roiSource === 'high') {
      setEditOrigin({ x: box.x + box.w / 2, y: box.y + box.h / 2 })
      setEditZoom(1.8)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roiSource, preview])

  useEffect(() => {
    const v = videoRef.current
    if (!streaming || !v || !streamRef.current) return
    v.srcObject = streamRef.current
    const markReady = () => setReady(true)
    v.onloadedmetadata = markReady
    v.oncanplay = markReady
    v.onplaying = markReady
    if (v.readyState >= 1) markReady()
    v.play?.().catch(() => {})
    // `preview` in deps: clearing the preview (Retake) re-mounts a NEW <video>, so this must
    // re-run to re-attach the stream — otherwise the camera is black after Retake.
  }, [streaming, preview])

  // Live overexposure/glare meter: sample the feed for blown-highlight fraction. Harsh overhead
  // light wrecks the segmentation matte (it washes out the crown/forehead), so we surface a meter
  // and a nudge to move out from under direct light. ~18% blown pixels reads as full red.
  useEffect(() => {
    if (!streaming) return undefined
    const c = document.createElement('canvas')
    c.width = 48
    c.height = 36
    const ctx = c.getContext('2d', { willReadFrequently: true })
    const id = setInterval(() => {
      const v = videoRef.current
      if (!v || !v.videoWidth) return
      const W2 = 48
      const H2 = 36
      ctx.drawImage(v, 0, 0, W2, H2)
      const d = ctx.getImageData(0, 0, W2, H2).data
      const n = W2 * H2
      let clipped = 0
      let sum = 0
      let topSum = 0
      let topN = 0
      for (let y = 0; y < H2; y++) {
        for (let x = 0; x < W2; x++) {
          const o = (y * W2 + x) * 4
          const L = d[o] * 0.299 + d[o + 1] * 0.587 + d[o + 2] * 0.114
          sum += L
          if (L > 235) clipped++
          if (y < H2 * 0.3) {
            topSum += L
            topN++
          }
        }
      }
      const clipFrac = clipped / n
      const meanL = sum / n / 255
      const topL = topSum / topN / 255
      // Lighting QUALITY, not just overexposure: the scan is bad at BOTH extremes — too DARK (the
      // conjunctiva colour can't be read) and too BRIGHT / overhead glare (blows highlights, breaks
      // the matte). Green only in the comfortable middle band. Thresholds calibrated from a real
      // screen recording: good light read m≈0.60–0.64 t≈0.70 c≈0.02; glare spiked c to 0.05–0.06.
      const dark = (0.34 - meanL) / 0.2 // fires below ~0.34 mean luminance (too dim)
      const bright = Math.max(
        (meanL - 0.72) / 0.2, // overall bright wash (sits above measured good light ~0.64)
        (topL - 0.8) / 0.18, // blown top region — overhead light on the crown
        clipFrac / 0.075, // blown-highlight fraction: good ≈0.02 (green) → glare ≈0.05–0.06 (red)
      )
      // EMA smoothing (~1s) so the verdict doesn't flicker green↔amber↔red between frames; a brief
      // glare spike has to persist to flip the chip.
      const raw = Math.max(0, Math.min(1, Math.max(dark, bright)))
      setExposure((p) => p * 0.7 + raw * 0.3)
      setExpDbg({ m: meanL, t: topL, c: clipFrac, dk: dark, br: bright })
    }, 300)
    return () => clearInterval(id)
  }, [streaming])
  // Mirror `preview` into a ref the rAF auto-capture loop can read, and stop that loop the
  // instant a still exists (manual capture, upload, or the auto grab itself).
  useEffect(() => {
    previewRef.current = preview
    if (preview) stopAutoCapture()
  }, [preview])

  // Stop the auto-capture loop on unmount.
  useEffect(() => () => stopAutoCapture(), [])

  useEffect(() => { meshPhaseRef.current = meshPhase }, [meshPhase])
  useEffect(() => { zoomedRef.current = zoomed }, [zoomed])

  // Continuous, damped digital zoom. Owns the video transform IMPERATIVELY (outside React) so it
  // eases at 60fps with no re-render churn — it glides instead of stepping. Active only once the
  // user has leaned in (`zoomed`), and magnifies with interOcular up to ZOOM_MAX.
  useEffect(() => {
    let raf
    const loop = () => {
      raf = requestAnimationFrame(loop)
      const v = videoRef.current
      if (!v) return
      let target = 1
      const io = lastIoRef.current
      if (!previewRef.current && zoomedRef.current && io > 0) {
        const t = (io - ZOOM_IO_START) / (ZOOM_IO_FULL - ZOOM_IO_START)
        target = Math.max(1, Math.min(ZOOM_MAX, 1 + t * (ZOOM_MAX - 1)))
      }
      zoomRef.current += (target - zoomRef.current) * ZOOM_EASE_K
      if (Math.abs(target - zoomRef.current) < 0.002) zoomRef.current = target
      v.style.transform = `scaleX(-1) scale(${zoomRef.current.toFixed(3)})`
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [])

  function stopStream() {
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
  }

  function newPreview(dataUrl) {
    roiReqRef.current++ // invalidate any in-flight Stage-2 ROI proposal from the previous photo
    setBox(DEFAULT_BOX)
    setNat(null)
    setRoiSource('manual')
    setRoiConfidence(0)
    setProposedMask(null)
    setEditZoom(1)
    setEditOrigin({ x: 0.5, y: 0.5 })
    setZoomed(false)
    setPreview(dataUrl)
  }

  // Stage-1 phase from the live face mesh (drives the friendly status chip). We also keep
  // the latest eye box: present while a face is tracked, null on 'searching'. So at capture
  // time it's the eye location for a framed-face shot, or null for a pulled-down-eyelid
  // close-up (face gone) — which correctly routes Stage 2 to a full-still scan.
  function handleMeshState(s) {
    if (s?.phase) setMeshPhase(s.phase)
    lastEyeBoxRef.current = s?.boxNorm || null
    if (s?.eyeBox) lastRawEyeBoxRef.current = s.eyeBox
    if (typeof s?.interOcular === 'number') lastIoRef.current = s.interOcular
    if (s?.approach) {
      setApproach(s.approach)
      // Lean-in drives the zoom (for framing the eye); auto-capture removed — the user taps the
      // "Capture photo" button. So we only latch/unlatch the zoom here.
      if (s.approach === 'approaching' || s.approach === 'closeup') setZoomed(true)
      else if (s.approach === 'seeking') setZoomed(false)
    }
  }

  // §3 instrumentation — make the next change MEASURED, not guessed. Records which branch fired,
  // whether a mask exists and its peak alpha, and the image's natural dims, to window.__pearlDetect
  // (console) + a dev state that drives the on-screen chip. Dev-only; a no-op in production.
  function recordDetect(branch, region, detected, mask, imgEl) {
    if (!import.meta.env.DEV) return
    let maskMax = null
    if (mask?.data) {
      maskMax = 0
      for (let i = 0; i < mask.data.length; i++) if (mask.data[i] > maskMax) maskMax = mask.data[i]
    }
    const dump = {
      branch,
      region: region || null,
      detectedBox: detected?.box || null,
      detectedConf: detected?.confidence ?? null,
      maskNull: !mask, // the mask actually shown (after the ellipse fallback) — null only on branch D
      rawMaskNull: !detected?.mask, // did the DETECTOR produce a mask? true = we synthesized it (§4 step 4)
      maskMax,
      maskWH: mask ? [mask.w, mask.h] : null,
      maskRegion: mask?.region || null,
      imgNatural: imgEl ? [imgEl.naturalWidth, imgEl.naturalHeight] : null,
    }
    if (typeof window !== 'undefined') window.__pearlDetect = dump
  }

  // Stage-2: PROPOSE a conjunctiva ROI on the captured still. Runs on the un-mirrored
  // preview <img> (correct color space). Never auto-submits — only pre-fills the box.
  // Every branch that sets a box ALSO sets a non-null matte (synthesized as a soft ellipse over
  // the box when the colour search produced none) so the editor never shows a box without pink.
  const ROI_CONF_THRESHOLD = 0.45
  function proposeRoi(imgEl) {
    if (!imgEl) return
    // Stage 2 (async): re-anchor the ROI to the correct eye, then OVERRIDE the sync proposal below
    // (the redness-alone search keeps grabbing the wrong eye). Default = per-eye redness scoring;
    // the hand path is disabled (HandLandmarker can't see the lid-pull gesture). See refineRoiPerEye.
    if (handDetectEnabled()) refineRoiFromHand(imgEl)
    else refineRoiPerEye(imgEl)
    // Stage 3 fallback (sync, instant so the editor is never empty): if Stage 1 was tracking a face
    // at capture, restrict the color search to the eye region (expanded for head-room) so the
    // detector can't latch onto lips/nostrils.
    const eye = lastEyeBoxRef.current
    // Tight expansion (0.15): `eye` is now the projected landmark conjunctiva ROI, so only a little
    // head-room is wanted — too much re-includes cheek/brow and the redness search drifts off-target.
    const region = eye ? expandBox(eye, 0.15) : null
    try {
      const detected = detectConjunctiva(imgEl, region)
      if (detected && detected.box && detected.confidence >= ROI_CONF_THRESHOLD) {
        const mask = detected.mask || ellipseMask(detected.box) // never a box without a matte
        setBox(detected.box)
        setRoiSource('high')
        setRoiConfidence(detected.confidence)
        setProposedMask(mask)
        recordDetect('A', region, detected, mask, imgEl)
        return
      }
      // Lower confidence but a redness blob WAS found — still propose its matte + box (this is
      // the branch the user was hitting, where the mask was never being set → "only the box").
      if (detected && detected.box && detected.mask) {
        setBox(detected.box)
        setRoiSource('high')
        setRoiConfidence(detected.confidence || 0)
        setProposedMask(detected.mask)
        recordDetect('B', region, detected, detected.mask, imgEl)
        return
      }
      // Color search didn't clear the bar, but if Stage 1 located the eye, that box is itself a
      // usable conjunctiva estimate. Carry a matte (synthesized if detection gave none) so the
      // editor shows pink, not just a box — the "only the box, no pink" branch the user hit.
      if (eye) {
        const fallbackBox = clampBox(eye)
        const mask = detected?.mask || ellipseMask(fallbackBox)
        setBox(fallbackBox)
        setRoiSource('high')
        setRoiConfidence(detected?.confidence || 0.5)
        setProposedMask(mask)
        recordDetect('C', region, detected, mask, imgEl)
        return
      }
    } catch (e) {
      // detection failed — fall through to the manual default; manual flow stays intact.
    }
    setRoiSource('manual')
    setRoiConfidence(0)
    setProposedMask(null) // symmetry with A/B/C — never leave a stale matte over the manual box
    recordDetect('D', region, null, null, imgEl)
  }

  // Stage 2 (DEFAULT) — per-eye conjunctiva scoring. Detect the face on the captured STILL (same
  // coordinate space as the box → no mirror/crop math), take BOTH eyes' lower-lid ROIs, run the
  // Stage-3 redness search inside each, and pick the eye with the real exposed pink. Only the
  // PULLED eye shows conjunctiva, so it wins — selecting the right eye WITHOUT hand detection, and
  // robust to the selfie mirror (the redness in the still is ground truth). Overrides the sync
  // proposal when a face is found; no-ops (keeping the sync proposal) otherwise.
  async function refineRoiPerEye(imgEl) {
    const myReq = roiReqRef.current // bail later if a newer capture/Retake supersedes this one
    let rois
    try {
      rois = await eyeRoisFromImage(imgEl)
    } catch {
      return
    }
    if (typeof window !== 'undefined') window.__pearlEyes = rois || null
    if (!rois) return // no face detectable on the still — keep the sync proposal
    // Score each eye by running the redness search inside its lower-lid ROI; the pulled eye's
    // exposed pink yields a confident blob, the unpulled eye's skin yields little/none.
    const cands = []
    for (const side of ['left', 'right']) {
      const roi = rois[side]
      if (!roi || roi.w <= 0 || roi.h <= 0) continue
      const region = expandBox(roi, 0.1)
      let det = null
      try {
        det = detectConjunctiva(imgEl, region)
      } catch {
        det = null
      }
      cands.push({ side, roi, region, det, score: det?.confidence || 0 })
    }
    if (!cands.length) return
    cands.sort((a, b) => b.score - a.score)
    const best = cands[0]
    if (typeof window !== 'undefined') {
      window.__pearlPerEye = cands.map((c) => ({ side: c.side, score: c.score, hasBox: !!c.det?.box }))
    }
    if (myReq !== roiReqRef.current) return // a newer capture/Retake happened — don't clobber it
    if (best.det && best.det.box) {
      const mask = best.det.mask || ellipseMask(best.det.box)
      setBox(best.det.box)
      setRoiSource('high')
      setRoiConfidence(best.det.confidence || 0.5)
      setProposedMask(mask)
      recordDetect('E', best.region, best.det, mask, imgEl) // E = per-eye redness winner
      return
    }
    // Face found but no pink in either eye (no lid pulled / conjunctiva not shown) → propose the
    // top-scoring eye's ROI with a synthesized matte so the box is at least on an eye, not the brow.
    const fb = clampBox(best.roi)
    setBox(fb)
    setRoiSource('high')
    setRoiConfidence(0.4)
    setProposedMask(ellipseMask(fb))
    recordDetect('E0', best.roi, null, ellipseMask(fb), imgEl)
  }

  // Stage 2 (DISABLED, behind window.__pearlHandDetect) — hand-anchored ROI. Kept for reference;
  // MediaPipe HandLandmarker can't detect the fingertip-only lid-pull gesture (verified). Detects
  // the finger on the captured still and restricts the redness search to the region above the
  // fingertip. Overrides the sync proposal when a hand is found; no-ops otherwise.
  async function refineRoiFromHand(imgEl) {
    let hand
    try {
      hand = await conjunctivaRegionFromHand(imgEl)
    } catch {
      return
    }
    if (typeof window !== 'undefined') window.__pearlHand = hand || null // §3 console trace
    if (!hand) return // no hand in the still — keep the Stage-3/landmark proposal
    try {
      const detected = detectConjunctiva(imgEl, hand.region)
      if (detected && detected.box) {
        const mask = detected.mask || ellipseMask(detected.box)
        setBox(detected.box)
        setRoiSource('high')
        setRoiConfidence(detected.confidence || 0.5)
        setProposedMask(mask)
        recordDetect('H', hand.region, detected, mask, imgEl) // H = hand-anchored, pink refined
        return
      }
    } catch {
      // redness pass failed inside the hand region — fall through to the hand region itself
    }
    // Hand found but no pink within the region → propose the hand region with a synthesized matte.
    const fb = clampBox(hand.region)
    setBox(fb)
    setRoiSource('high')
    setRoiConfidence(0.5)
    setProposedMask(ellipseMask(fb))
    recordDetect('H0', hand.region, null, ellipseMask(fb), imgEl) // H0 = hand region, no pink found
  }

  // Grab the still. `cropNorm` (raw, un-mirrored, normalized {x,y,w,h}) optionally captures a
  // ZOOMED sub-rect — used so the auto-capture saves the magnified eye region the user saw,
  // making the conjunctiva fill the frame. No arg = full frame (the manual-tap default).
  function capture(cropNorm) {
    const v = videoRef.current
    if (!v) return
    const vw = v.videoWidth || 1920
    const vh = v.videoHeight || 1080
    const c = cropNorm || { x: 0, y: 0, w: 1, h: 1 }
    const sx = Math.max(0, Math.round(c.x * vw))
    const sy = Math.max(0, Math.round(c.y * vh))
    const sw = Math.max(1, Math.round(c.w * vw))
    const sh = Math.max(1, Math.round(c.h * vh))
    const canvas = document.createElement('canvas')
    canvas.width = sw
    canvas.height = sh
    const ctx = canvas.getContext('2d')
    // Flip horizontally so the saved image matches the mirrored selfie preview the user saw.
    // The source rect (sx,sy,sw,sh) is in raw video pixels regardless of the destination flip.
    ctx.translate(sw, 0)
    ctx.scale(-1, 1)
    ctx.drawImage(v, sx, sy, sw, sh, 0, 0, sw, sh)
    // Restrict Stage 2 to the ACTUAL eye: project the live landmark conjunctiva ROI (raw-video,
    // un-mirrored MediaPipe coords) into THIS still's space — the zoom crop `c` plus the horizontal
    // selfie mirror this capture applied. The old hardcoded box expanded to ~full-frame, so the
    // redness search grabbed the reddest blob (lips/ear/cheek). null → no landmark this frame →
    // proposeRoi does a full-still scan. Dev: window.__pearlMirrorRoi = false flips the mirror if
    // the box lands on the wrong horizontal side.
    const mirrorRoi = !(typeof window !== 'undefined' && window.__pearlMirrorRoi === false)
    lastEyeBoxRef.current = projectBoxIntoCrop(lastEyeBoxRef.current, c, mirrorRoi)
    newPreview(canvas.toDataURL('image/jpeg', 0.9))
  }

  // Grade the auto-capture target — the ZOOMED center crop (what actually gets captured), not
  // the whole frame — so blur/glare/exposure reflect the eye region the user is presenting.
  function gradeFrame() {
    const v = videoRef.current
    if (!v || !v.videoWidth) return null
    const crop = centerCropNorm(v, Math.max(1, zoomRef.current))
    const srcX = Math.round(crop.x * v.videoWidth)
    const srcY = Math.round(crop.y * v.videoHeight)
    const srcW = Math.max(1, Math.round(crop.w * v.videoWidth))
    const srcH = Math.max(1, Math.round(crop.h * v.videoHeight))
    const sw = 160
    const sh = Math.max(1, Math.round((sw * srcH) / srcW))
    let c = autoRef.current.canvas
    if (!c) {
      c = document.createElement('canvas')
      autoRef.current.canvas = c
    }
    c.width = sw
    c.height = sh
    const cx = c.getContext('2d', { willReadFrequently: true })
    if (!cx) return null
    try {
      cx.drawImage(v, srcX, srcY, srcW, srcH, 0, 0, sw, sh)
      const img = cx.getImageData(0, 0, sw, sh)
      // minBlur:0 — blur is gated RELATIVELY in the loop (this frame vs the best seen this
      // session) so it adapts to lighting/sensor rather than an absolute floor.
      // Lower the exposure floor: a zoomed eye-socket crop is legitimately darker than a full
      // face, so [28..] caused the countdown to never pass and "never capture". [16, 248] + a
      // touch more glare tolerance lets it complete on the dark close-up.
      return { q: captureQuality(img, { minBlur: 0, maxGlare: 0.18, lumRange: [16, 248] }), img }
    } catch {
      return null
    }
  }

  function stopAutoCapture() {
    autoRef.current.running = false
    if (autoRef.current.raf) cancelAnimationFrame(autoRef.current.raf)
    autoRef.current.raf = 0
    autoRef.current.passStart = 0
  }

  // Hold-steady countdown: advance only while the frame keeps passing QC; reset visibly if it
  // drops; auto-grab when it has held clean for AUTO_CAPTURE_HOLD_MS. Calls capture() — which
  // lands on the editor, where the human still confirms and taps Analyze.
  function startAutoCapture() {
    if (autoRef.current.running) return
    autoRef.current.running = true
    autoRef.current.passStart = 0
    autoRef.current.bestBlur = 0
    autoRef.current.lastDetectAt = 0
    autoRef.current.liveConf = 0
    const tick = () => {
      if (!autoRef.current.running) return
      if (previewRef.current) {
        stopAutoCapture()
        return
      }
      const g = gradeFrame()
      const now = performance.now()
      if (g) {
        const q = g.q
        if (q.blur > autoRef.current.bestBlur) autoRef.current.bestBlur = q.blur
        const blurOk = autoRef.current.bestBlur < 1 || q.blur >= autoRef.current.bestBlur * 0.4
        // Throttled LIVE conjunctiva check (~every 120ms): the countdown may only advance when a
        // real red rim is actually visible — NOT merely sharp+bright. This is what stops it from
        // capturing / "going green" on a full face with no eye shown.
        if (now - autoRef.current.lastDetectAt > 120) {
          autoRef.current.lastDetectAt = now
          let conf = 0
          try {
            const d = detectConjunctivaFromImageData(g.img)
            conf = d ? d.confidence : 0
          } catch {
            conf = 0
          }
          autoRef.current.liveConf = conf
        }
        const seesRim = autoRef.current.liveConf >= LIVE_DETECT_FLOOR
        if (q.ok && blurOk && seesRim) {
          if (!autoRef.current.passStart) autoRef.current.passStart = now
          const held = now - autoRef.current.passStart
          setCaptureProgress(Math.min(1, held / AUTO_CAPTURE_HOLD_MS))
          setHoldHint('Hold steady…')
          if (held >= AUTO_CAPTURE_HOLD_MS) {
            stopAutoCapture()
            setCaptureProgress(0)
            setHoldHint('')
            capture(centerCropNorm(videoRef.current, Math.max(1, zoomRef.current)))
            return
          }
        } else {
          autoRef.current.passStart = 0
          setCaptureProgress(0)
          setHoldHint(
            !seesRim
              ? 'Pull your lower eyelid down to show the pink rim'
              : q.glareFrac > 0.1
              ? 'Reduce glare — tilt away from the light'
              : q.meanLum < 16
              ? 'Too dark — find more light'
              : 'Hold steady…'
          )
        }
      }
      autoRef.current.raf = requestAnimationFrame(tick)
    }
    autoRef.current.raf = requestAnimationFrame(tick)
  }

  function onFile(e) {
    const file = e.target.files?.[0]
    if (!file) return
    // An uploaded photo has no relation to the live camera's eye box — clear it so Stage 2
    // scans the whole uploaded image rather than a stale region.
    lastEyeBoxRef.current = null
    const reader = new FileReader()
    reader.onload = () => newPreview(String(reader.result))
    reader.readAsDataURL(file)
  }

  function confirm() {
    if (!nat) return
    // Convert the normalized box to integer-pixel bbox in the image's own space.
    const x1 = Math.round(box.x * nat.w)
    const y1 = Math.round(box.y * nat.h)
    const x2 = Math.max(x1 + 1, Math.round((box.x + box.w) * nat.w))
    const y2 = Math.max(y1 + 1, Math.round((box.y + box.h) * nat.h))
    // Normalize to a standard JPEG. The browser already decoded the image to show
    // the preview, so re-drawing it to a canvas guarantees the backend gets a format
    // it can decode (fixes uploads like HEIC/odd formats the backend's PIL rejects).
    // Done at natural size, so the pixel bbox above stays valid.
    let image = preview
    try {
      const c = document.createElement('canvas')
      c.width = nat.w
      c.height = nat.h
      c.getContext('2d').drawImage(previewImgRef.current, 0, 0, nat.w, nat.h)
      image = c.toDataURL('image/jpeg', 0.92)
    } catch (e) {
      // keep the original preview if re-encoding fails (e.g. a tainted canvas)
    }
    stopStream()
    onCapture(image, { boxNorm: box, bbox: [x1, y1, x2, y2], dims: { w: nat.w, h: nat.h } })
  }

  // Editor zoom controls (fine ROI adjustment). Zoom-in re-centers the view on the box; full
  // zoom-out recenters. The origin stays frozen between steps so dragging the box behaves normally.
  const editZoomIn = () => {
    setEditOrigin({ x: box.x + box.w / 2, y: box.y + box.h / 2 })
    setEditZoom((z) => Math.min(3, Math.round((z + 0.5) * 10) / 10))
  }
  const editZoomOut = () =>
    setEditZoom((z) => {
      const n = Math.max(1, Math.round((z - 0.5) * 10) / 10)
      if (n === 1) setEditOrigin({ x: 0.5, y: 0.5 })
      return n
    })

  const showLiveCamera = !error && !preview
  // Single coaching line, shown BELOW the circle (not clipped inside it). The head-turn scan
  // copy gives way to the lid-pull copy once the scan goes green.
  const coach = !ready
    ? 'Starting camera…'
    : approach === 'closeup' || approach === 'approaching'
    ? 'Pull your lower eyelid down, then tap Capture photo'
    : meshPhase === 'complete'
    ? 'Great — move in close, then tap Capture photo'
    : meshPhase === 'scanning'
    ? 'Slowly turn your head to scan'
    : 'Center your face in the circle'
  const coachStrong = approach === 'approaching' || approach === 'closeup' || meshPhase === 'complete'

  // Lighting verdict. The chip (rendered ABOVE the circle) states it in words + colour; the bold
  // border glow blooms on a problem. The score is two-sided (too dark / too bright), so the message
  // names the actual problem instead of always saying "too bright".
  const expLevel = exposure > 0.66 ? 'bad' : exposure > 0.33 ? 'warn' : 'good'
  const expDark = expDbg ? expDbg.dk >= expDbg.br : false // which side is failing
  const expCol = expLevel === 'bad' ? '239,68,68' : expLevel === 'warn' ? '245,158,11' : '52,199,89'
  const expText =
    expLevel === 'good'
      ? 'Good light ✓'
      : expDark
      ? expLevel === 'bad'
        ? 'Too dark — add more light'
        : 'A little dark — add light'
      : expLevel === 'bad'
      ? 'Too bright — move out of the light'
      : 'A bit bright — ease off the light'
  const ringStyle = {
    boxShadow:
      expLevel === 'good'
        ? 'none'
        : `0 0 0 ${expLevel === 'bad' ? 4 : 3}px rgba(${expCol},0.9), 0 0 ${
            expLevel === 'bad' ? 40 : 22
          }px ${expLevel === 'bad' ? 10 : 4}px rgba(${expCol},${expLevel === 'bad' ? 0.75 : 0.5})`,
    transition: 'box-shadow 250ms ease',
  }

  return (
    <div className="animate-rise rounded-3xl border border-heal-line bg-card p-3 shadow-soft">
      {/* ── Preview with adjustable ROI ─────────────────────────────────── */}
      {preview ? (
        <>
          <div className="relative mx-auto aspect-square w-[88%] max-w-[20rem] overflow-hidden rounded-full bg-heal-ink/90 ring-1 ring-heal-line">
            {/* Zoomable layer: photo + ROI scale together so the box stays aligned with the image.
                transform-origin is the (frozen) box center so zoom focuses on the conjunctiva. The
                box's NORMALIZED coords are unaffected, so confirm()/detection stay correct. */}
            <div
              className="relative h-full w-full"
              style={{
                transform: `scale(${editZoom})`,
                transformOrigin: `${editOrigin.x * 100}% ${editOrigin.y * 100}%`,
                transition: 'transform 200ms ease',
              }}
            >
              <img
                ref={previewImgRef}
                src={preview}
                alt="captured eye"
                className="h-full w-full object-cover select-none"
                draggable="false"
                onLoad={(e) => {
                  setNat({ w: e.target.naturalWidth, h: e.target.naturalHeight })
                  proposeRoi(e.target)
                }}
              />
              {nat && <AdjustableRoi box={box} onChange={setBox} mask={proposedMask} zoom={editZoom} />}
            </div>
          </div>
          {nat && (
            <div className="mt-2 flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={editZoomOut}
                disabled={editZoom <= 1}
                aria-label="Zoom out"
                className="grid h-9 w-9 place-items-center rounded-full border border-heal-line bg-white text-xl font-bold leading-none text-heal-ink shadow-sm transition active:scale-95 disabled:opacity-40"
              >
                −
              </button>
              <span className="min-w-[3rem] text-center text-[12px] font-semibold text-heal-muted">
                {Math.round(editZoom * 100)}%
              </span>
              <button
                type="button"
                onClick={editZoomIn}
                disabled={editZoom >= 3}
                aria-label="Zoom in"
                className="grid h-9 w-9 place-items-center rounded-full border border-heal-line bg-white text-xl font-bold leading-none text-heal-ink shadow-sm transition active:scale-95 disabled:opacity-40"
              >
                +
              </button>
            </div>
          )}
          <p
            className={`mt-3 px-1 text-center text-[12.5px] font-semibold ${
              roiSource === 'high' ? 'text-heal-green' : 'text-heal-amber'
            }`}
          >
            {roiSource === 'high'
              ? `Auto-detected the pink rim${
                  roiConfidence ? ` · ${Math.round(roiConfidence * 100)}%` : ''
                } — adjust if needed`
              : 'Couldn’t auto-detect — drag the box over the pink inner eyelid'}
          </p>
          <p className="mt-0.5 px-1 text-center text-[11.5px] text-heal-muted">
            Move it, or drag a corner to resize, then analyze.
          </p>
        </>
      ) : (
        /* ── Live camera — circular Face-ID-style frame ─────────────────── */
        <>
          {/* Lighting verdict chip — ABOVE the circle (legible on the card, not over the video).
              Dev build appends m=mean t=top c=clip so we can calibrate the band, then lock it. */}
          {showLiveCamera && ready && (
            <div className="mb-2 flex justify-center">
              <span
                className="rounded-full px-3.5 py-1 text-[12.5px] font-semibold text-white shadow-sm"
                style={{ backgroundColor: `rgba(${expCol},0.95)` }}
              >
                {expText}
              </span>
            </div>
          )}
          <div
            className="relative mx-auto aspect-square w-[88%] max-w-[20rem] overflow-hidden rounded-full bg-heal-ink/90"
            style={ringStyle}
          >
          {showLiveCamera && (
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="h-full w-full object-cover"
              style={{ willChange: 'transform' }}
            />
          )}

          {/* Stage 1: once the scan completes, blur+greyscale the background, person stays sharp.
              The reveal PERSISTS through the lean-in zoom — the old `&& !zoomed` gate hard-cut it to
              raw colour the instant the zoom latched (clearLayers snaps opacity to 0, a jarring pop),
              so it's gone. Sits under the ring (z-10); mounts with the camera to preload. */}
          {showLiveCamera && (
            <BackgroundBlurOverlay
              videoRef={videoRef}
              active={ready && meshPhase === 'complete'}
            />
          )}

          {/* Stage 1: live Face-ID-style scan ring over the video (guidance only). */}
          {showLiveCamera && (
            <FaceMeshOverlay
              videoRef={videoRef}
              active={showLiveCamera && ready}
              onState={handleMeshState}
            />
          )}

          {error && (
            <div className="absolute inset-0 grid place-items-center p-6 text-center">
              <div>
                <p className="text-sm font-semibold text-white/90">Camera unavailable</p>
                <p className="mt-1 text-xs text-white/60">
                  No problem — upload a clear photo of the resident's lower eyelid instead.
                </p>
              </div>
            </div>
          )}

          {showLiveCamera && !ready && (
            <div className="absolute inset-0 grid place-items-center bg-heal-ink/30">
              <span className="text-xs font-medium text-white/80">Starting camera…</span>
            </div>
          )}
          </div>
        </>
      )}

      {!preview && (
        <p
          className={`mt-3 px-1 text-center text-[13px] font-semibold leading-relaxed transition-colors ${
            coachStrong ? 'text-heal-green' : 'text-heal-muted'
          }`}
        >
          {coach}
        </p>
      )}

      {/* Controls */}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {showLiveCamera && (
          <button
            type="button"
            onClick={() => capture(centerCropNorm(videoRef.current, Math.max(1, zoomRef.current)))}
            disabled={!ready}
            className="inline-flex items-center gap-2 rounded-full bg-heal-green px-5 py-2.5 text-sm font-semibold text-white shadow-soft
                       transition-all duration-150 hover:-translate-y-0.5 hover:bg-heal-greenDark hover:shadow-lift active:translate-y-0 active:scale-[0.98] disabled:opacity-50"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M4 7h3l1.5-2h7L18 7h2a1 1 0 011 1v10a1 1 0 01-1 1H4a1 1 0 01-1-1V8a1 1 0 011-1z" strokeLinejoin="round" />
              <circle cx="12" cy="13" r="3.2" />
            </svg>
            Capture photo
          </button>
        )}

        {preview && (
          <>
            <button
              type="button"
              onClick={confirm}
              disabled={!nat}
              className="rounded-full bg-heal-green px-5 py-2.5 text-sm font-semibold text-white shadow-soft
                         transition-all duration-150 hover:-translate-y-0.5 hover:bg-heal-greenDark hover:shadow-lift active:translate-y-0 active:scale-[0.98] disabled:opacity-50"
            >
              Analyze this region
            </button>
            <button
              type="button"
              onClick={() => {
                roiReqRef.current++ // drop any in-flight Stage-2 proposal for the retaken photo
                setApproach('seeking')
                setZoomed(false)
                setBox(DEFAULT_BOX)
                setNat(null)
                setRoiSource('manual')
                setRoiConfidence(0)
                setProposedMask(null)
                setPreview(null) // back to the live camera, ready to capture again
              }}
              className="rounded-full border border-heal-line bg-white px-4 py-2.5 text-sm font-semibold text-heal-muted
                         transition hover:bg-heal-mint"
            >
              Retake
            </button>
          </>
        )}

        {!preview && (
          <label className="ml-auto cursor-pointer rounded-full px-3 py-2.5 text-sm font-semibold text-heal-muted underline-offset-2 transition hover:text-heal-greenDark hover:underline">
            Upload instead
            <input type="file" accept="image/*" className="hidden" onChange={onFile} />
          </label>
        )}
      </div>
    </div>
  )
}

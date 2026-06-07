// Stage 2 of auto-detection: a LAB-redness color heuristic that runs on the CAPTURED
// STILL (no face in frame) and PROPOSES a conjunctiva ROI box. It produces NO hemoglobin
// value — the user still confirms the box and taps "Analyze". The palpebral conjunctiva
// is the reddest/pinkest exposed tissue (whiter sclera above, skin below), and the
// hemoglobin model keys on that erythema, so we target the reddest plausible blob.
//
// detectConjunctivaFromImageData is PURE (no DOM) so it can be unit-tested in node; the
// DOM-only detectConjunctiva wrapper just rasterizes an <img>/<canvas> and delegates.

// Downscale target — the longest side of the working grid. Keeps the per-pixel scan and
// the connected-component pass cheap (~a few thousand cells) regardless of capture size.
const SCAN_MAX = 128

// ── Public API ─────────────────────────────────────────────────────────────

// Pure core. imageData: { data: Uint8ClampedArray (RGBA), width, height }.
// Optional `region` ({x,y,w,h} normalized): restrict the search to that sub-rectangle
// (e.g. the Stage-1 eye box) — the detector crops to it, finds the conjunctiva within,
// and maps the result back to full-image coords. This keeps the "conjunctiva is central"
// assumption valid and excludes redder/more-central distractors (lips, nostrils) when the
// still contains a whole face. With no region it scans the full image (correct for a
// pulled-down-eyelid close-up, where the conjunctiva already is central).
// Returns { box: {x,y,w,h} normalized 0..1 in the image's OWN space, confidence: 0..1 }
// or null when no plausible conjunctiva blob is found.
export function detectConjunctivaFromImageData(imageData, region = null) {
  if (!imageData || !imageData.data || !imageData.width || !imageData.height) return null
  const { data, width, height } = imageData
  if (data.length < width * height * 4) return null

  // Region-restricted search: crop -> detect within the crop -> map box back to full image.
  if (region && region.w > 0 && region.h > 0) {
    const cropped = cropImageData(data, width, height, region)
    if (!cropped) return null
    const inner = detectConjunctivaFromImageData(cropped) // no region on the crop itself
    if (!inner) return null
    return {
      box: {
        x: clamp01(region.x + inner.box.x * region.w),
        y: clamp01(region.y + inner.box.y * region.h),
        w: clamp01(inner.box.w * region.w),
        h: clamp01(inner.box.h * region.h),
      },
      confidence: inner.confidence,
      mask: inner.mask ? { ...inner.mask, region } : null,
    }
  }

  // 1. Downscale (box-average) to a small grid for cheap scanning.
  const grid = downscale(data, width, height, SCAN_MAX)
  const gw = grid.width
  const gh = grid.height
  if (gw < 4 || gh < 4) return null

  // 2. Per-cell "conjunctiva-ness" score from redness, with rejects for shadow / glare /
  //    skin and a soft center bias.
  const score = new Float32Array(gw * gh)
  let scored = 0
  for (let gy = 0; gy < gh; gy++) {
    // distance-from-vertical-center weight (conjunctiva sits centrally)
    const dy = Math.abs((gy + 0.5) / gh - 0.5) * 2 // 0 center .. 1 edge
    for (let gx = 0; gx < gw; gx++) {
      const idx = (gy * gw + gx) * 4
      const r = grid.data[idx]
      const g = grid.data[idx + 1]
      const b = grid.data[idx + 2]
      const dx = Math.abs((gx + 0.5) / gw - 0.5) * 2
      const edge = Math.max(dx, dy)
      const s = pixelScore(r, g, b, edge)
      score[gy * gw + gx] = s
      if (s > 0) scored++
    }
  }
  if (scored < 6) return null

  // 3. Threshold relative to the score distribution (adaptive — lighting varies a lot).
  let maxScore = 0
  let sumScore = 0
  let posCount = 0
  for (let i = 0; i < score.length; i++) {
    const s = score[i]
    if (s > maxScore) maxScore = s
    if (s > 0) {
      sumScore += s
      posCount++
    }
  }
  if (maxScore <= 0 || posCount === 0) return null
  const meanPos = sumScore / posCount
  // Keep cells clearly above the mean of positive cells, gated to a fraction of the peak.
  const thresh = Math.max(meanPos * 1.05, maxScore * 0.45)
  const mask = new Uint8Array(gw * gh)
  let on = 0
  for (let i = 0; i < score.length; i++) {
    if (score[i] >= thresh) {
      mask[i] = 1
      on++
    }
  }
  if (on < 4) return null

  // 4. Morphological cleanup on the downscaled grid: erode then dilate (open) to drop
  //    speckle, then dilate to reconnect a thin band.
  let clean = erode(mask, gw, gh)
  clean = dilate(clean, gw, gh)
  clean = dilate(clean, gw, gh)
  if (countOn(clean) < 4) {
    // erosion wiped a thin band — fall back to the raw threshold mask.
    clean = mask
  }

  // 5. Largest connected component (4-connectivity flood fill).
  const comp = largestComponent(clean, gw, gh)
  if (!comp || comp.size < 4) return null

  // 6. Plausibility rejects: too small, fills almost the whole frame, heavy edge contact,
  //    or a wild aspect ratio.
  const blobW = comp.maxX - comp.minX + 1
  const blobH = comp.maxY - comp.minY + 1
  const areaFrac = comp.size / (gw * gh)
  const aspect = blobW / Math.max(1, blobH)
  if (areaFrac < 0.004) return null // smaller than ~0.4% of frame = noise
  if (areaFrac > 0.85) return null // covers the whole frame = not a conjunctiva (e.g. all-red)
  if (aspect > 9 || aspect < 0.11) return null // implausibly thin sliver

  // Heavy edge contact (touches >75% of any frame edge) is implausible for a central blob.
  if (
    comp.edgeTop > gw * 0.75 ||
    comp.edgeBottom > gw * 0.75 ||
    comp.edgeLeft > gh * 0.75 ||
    comp.edgeRight > gh * 0.75
  ) {
    return null
  }

  // 7. Bounding box (normalized) with a small pad so the band's edges aren't clipped.
  const padX = blobW * 0.12
  const padY = blobH * 0.18
  const x0 = clamp01((comp.minX - padX) / gw)
  const y0 = clamp01((comp.minY - padY) / gh)
  const x1 = clamp01((comp.maxX + 1 + padX) / gw)
  const y1 = clamp01((comp.maxY + 1 + padY) / gh)
  const box = { x: x0, y: y0, w: clamp01(x1 - x0), h: clamp01(y1 - y0) }
  if (box.w <= 0 || box.h <= 0) return null

  // 8. Confidence — conservative. Combine:
  //    (a) redness separation: how much the blob's mean score beats the background mean,
  //    (b) a size/position plausibility bonus.
  const conf = confidenceOf(score, clean, comp, gw, gh, box)

  // Soft pink-region matte (alpha 0..1 per grid cell) for the editor overlay — a feathered
  // highlight of just the conjunctiva, not a rectangle. region = full image here; the
  // region-wrapper above remaps it back into the original image's coordinates.
  const softMask = buildMask(score, gw, gh, maxScore)

  return { box, confidence: conf, mask: softMask }
}

// Feather the per-cell redness score into a soft alpha matte (0..1), relative to the peak so it
// reads as a smooth glow over the rim. Returns { data:Float32Array(gw*gh), w, h, region }.
function buildMask(score, gw, gh, maxScore) {
  const data = new Float32Array(gw * gh)
  const region = { x: 0, y: 0, w: 1, h: 1 }
  if (maxScore > 0) {
    for (let i = 0; i < score.length; i++) {
      const r = score[i] / maxScore
      data[i] = r <= 0.25 ? 0 : Math.min(1, (r - 0.25) / 0.75) // soft floor at 25% of peak
    }
  }
  return { data, w: gw, h: gh, region }
}

// Synthesize a soft feathered-ellipse matte filling a box, in the SAME shape buildMask produces
// ({data, w, h, region}) so AdjustableRoi paints it identically. Used as a fallback so a proposed
// box ALWAYS carries a visible pink matte even when the colour search returned a box but no mask
// (or only a Stage-1 eye-box estimate) — fixes the "box shows but no pink" case.
export function ellipseMask(box, dim = 48) {
  // Clamp so the region stays inside the image AND x+w<=1 / y+h<=1. Independent per-field clamping
  // would let an off-edge box overhang and paint the matte past the photo; this matches clampBox.
  const x = clamp01(box.x)
  const y = clamp01(box.y)
  const region = { x, y, w: clamp01(Math.min(box.w, 1 - x)), h: clamp01(Math.min(box.h, 1 - y)) }
  const data = new Float32Array(dim * dim)
  for (let gy = 0; gy < dim; gy++) {
    const ny = ((gy + 0.5) / dim - 0.5) * 2 // -1 (top) .. 1 (bottom)
    for (let gx = 0; gx < dim; gx++) {
      const nx = ((gx + 0.5) / dim - 0.5) * 2 // -1 (left) .. 1 (right)
      const d = Math.sqrt(nx * nx + ny * ny) // 0 centre .. 1 at the inscribed-ellipse edge
      let a
      if (d >= 1) a = 0 // outside the ellipse (the rect's corners)
      else if (d <= 0.55) a = 1 // solid core
      else {
        const t = 1 - (d - 0.55) / 0.45 // 1 -> 0 across the feather band
        a = t * t * (3 - 2 * t) // smoothstep for a soft shoulder
      }
      data[gy * dim + gx] = a
    }
  }
  return { data, w: dim, h: dim, region }
}

// DOM wrapper: rasterize an <img> / <canvas> to an offscreen canvas, read pixels, delegate.
// `region` (optional, normalized {x,y,w,h}) restricts the search — see the pure core.
export function detectConjunctiva(imgElOrCanvas, region = null) {
  if (!imgElOrCanvas) return null
  const w =
    imgElOrCanvas.naturalWidth || imgElOrCanvas.videoWidth || imgElOrCanvas.width || 0
  const h =
    imgElOrCanvas.naturalHeight || imgElOrCanvas.videoHeight || imgElOrCanvas.height || 0
  if (!w || !h) return null
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null
  try {
    ctx.drawImage(imgElOrCanvas, 0, 0, w, h)
    const imageData = ctx.getImageData(0, 0, w, h)
    return detectConjunctivaFromImageData(imageData, region)
  } catch (e) {
    // tainted canvas (cross-origin) or draw failure — no proposal, caller keeps default ROI.
    return null
  }
}

export default detectConjunctiva

// ── Heuristics ──────────────────────────────────────────────────────────────

// sRGB (0..255) -> approximate CIELAB. Returns { L (0..100), a, b }. The cube-root
// nonlinearity is what makes a* a perceptually-useful redness axis (vs a raw R-G).
function rgbToLab(r, g, b) {
  let R = r / 255
  let G = g / 255
  let B = b / 255
  R = R > 0.04045 ? Math.pow((R + 0.055) / 1.055, 2.4) : R / 12.92
  G = G > 0.04045 ? Math.pow((G + 0.055) / 1.055, 2.4) : G / 12.92
  B = B > 0.04045 ? Math.pow((B + 0.055) / 1.055, 2.4) : B / 12.92
  // linear sRGB -> XYZ (D65), then normalize by the D65 white point.
  const x = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047
  const y = R * 0.2126 + G * 0.7152 + B * 0.0722
  const z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883
  const fx = labF(x)
  const fy = labF(y)
  const fz = labF(z)
  return {
    L: 116 * fy - 16,
    a: 500 * (fx - fy),
    b: 200 * (fy - fz),
  }
}

function labF(t) {
  return t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116
}

// Per-pixel conjunctiva-ness in [0, ~1.5]. 0 means "reject this pixel".
function pixelScore(r, g, b, edge) {
  const { L, a, b: bb } = rgbToLab(r, g, b)

  // Reject near-black shadow and blown-out glare outright.
  if (L < 14) return 0 // deep shadow
  if (L > 96) return 0 // blown-out highlight / glare

  // a* is the redness axis. Conjunctiva is distinctly red (positive a*). Skin is also
  // somewhat red but with notably higher b* (yellow) and a smaller a*-b* gap.
  if (a <= 9) return 0 // not red enough (sclera/white, skin, blues, greens) — raised to reject warm skin

  // Redness term: reward high a*, scaled. Typical strong red conjunctiva a* ~ 25-50.
  const redness = Math.min(1, (a - 6) / 40)

  // Saturation/chroma — glare is bright but low-chroma; require some chroma so we don't
  // latch onto bright pinkish-white highlights.
  const chroma = Math.sqrt(a * a + bb * bb)
  if (chroma < 10) return 0
  const chromaTerm = Math.min(1, chroma / 45)

  // Skin penalty: skin tends to be yellow-red (b* high relative to a*). Conjunctiva is
  // more purely red, so a* should dominate b*. Penalize when b* >= a* (yellowish).
  let skinTerm = 1
  if (bb > a * 0.7) {
    skinTerm = Math.max(0.1, 1 - (bb - a * 0.7) / 25)
  }

  // Center bias — conjunctiva is roughly central; softly downweight frame edges.
  const centerTerm = 1 - 0.45 * edge * edge

  const s = redness * (0.55 + 0.45 * chromaTerm) * skinTerm * centerTerm
  return s > 0 ? s : 0
}

// Crop an RGBA buffer to a normalized region. Returns { data, width, height } or null if
// the region is degenerate. Used to restrict detection to the Stage-1 eye box.
function cropImageData(data, width, height, region) {
  const rx0 = clampInt(Math.floor(region.x * width), 0, width - 1)
  const ry0 = clampInt(Math.floor(region.y * height), 0, height - 1)
  const rx1 = clampInt(Math.ceil((region.x + region.w) * width), rx0 + 1, width)
  const ry1 = clampInt(Math.ceil((region.y + region.h) * height), ry0 + 1, height)
  const cw = rx1 - rx0
  const ch = ry1 - ry0
  if (cw < 2 || ch < 2) return null
  const out = new Uint8ClampedArray(cw * ch * 4)
  for (let y = 0; y < ch; y++) {
    let src = ((ry0 + y) * width + rx0) * 4
    let dst = y * cw * 4
    for (let x = 0; x < cw; x++) {
      out[dst] = data[src]
      out[dst + 1] = data[src + 1]
      out[dst + 2] = data[src + 2]
      out[dst + 3] = data[src + 3]
      src += 4
      dst += 4
    }
  }
  return { data: out, width: cw, height: ch }
}

function clampInt(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v
}

// ── Image ops (all on the small downscaled grid) ────────────────────────────

// Box-average downscale of an RGBA buffer to a grid whose longest side <= maxDim.
// Returns { data: Uint8ClampedArray (RGBA), width, height }.
function downscale(data, width, height, maxDim) {
  const scale = Math.min(1, maxDim / Math.max(width, height))
  const gw = Math.max(1, Math.round(width * scale))
  const gh = Math.max(1, Math.round(height * scale))
  const out = new Uint8ClampedArray(gw * gh * 4)
  // For each output cell, average the source pixels mapping into it.
  for (let gy = 0; gy < gh; gy++) {
    const sy0 = Math.floor((gy / gh) * height)
    const sy1 = Math.max(sy0 + 1, Math.floor(((gy + 1) / gh) * height))
    for (let gx = 0; gx < gw; gx++) {
      const sx0 = Math.floor((gx / gw) * width)
      const sx1 = Math.max(sx0 + 1, Math.floor(((gx + 1) / gw) * width))
      let rs = 0
      let gs = 0
      let bs = 0
      let n = 0
      for (let sy = sy0; sy < sy1; sy++) {
        let rowBase = (sy * width + sx0) * 4
        for (let sx = sx0; sx < sx1; sx++) {
          rs += data[rowBase]
          gs += data[rowBase + 1]
          bs += data[rowBase + 2]
          n++
          rowBase += 4
        }
      }
      const o = (gy * gw + gx) * 4
      if (n > 0) {
        out[o] = rs / n
        out[o + 1] = gs / n
        out[o + 2] = bs / n
        out[o + 3] = 255
      }
    }
  }
  return { data: out, width: gw, height: gh }
}

// 4-neighbor erosion: a cell stays on only if all 4 orthogonal neighbors are on.
function erode(mask, w, h) {
  const out = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      if (!mask[i]) continue
      if (
        x > 0 && mask[i - 1] &&
        x < w - 1 && mask[i + 1] &&
        y > 0 && mask[i - w] &&
        y < h - 1 && mask[i + w]
      ) {
        out[i] = 1
      }
    }
  }
  return out
}

// 4-neighbor dilation: a cell turns on if it or any orthogonal neighbor is on.
function dilate(mask, w, h) {
  const out = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      if (
        mask[i] ||
        (x > 0 && mask[i - 1]) ||
        (x < w - 1 && mask[i + 1]) ||
        (y > 0 && mask[i - w]) ||
        (y < h - 1 && mask[i + w])
      ) {
        out[i] = 1
      }
    }
  }
  return out
}

function countOn(mask) {
  let n = 0
  for (let i = 0; i < mask.length; i++) if (mask[i]) n++
  return n
}

// Largest 4-connected component via an explicit-stack flood fill. Returns the component's
// size, bounding box, and per-edge contact counts (how many on-cells lie on each frame edge).
function largestComponent(mask, w, h) {
  const labels = new Int32Array(w * h).fill(0)
  let best = null
  const stack = []
  let label = 0
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || labels[start]) continue
    label++
    let size = 0
    let minX = w
    let minY = h
    let maxX = 0
    let maxY = 0
    let edgeTop = 0
    let edgeBottom = 0
    let edgeLeft = 0
    let edgeRight = 0
    stack.length = 0
    stack.push(start)
    labels[start] = label
    while (stack.length) {
      const i = stack.pop()
      const x = i % w
      const y = (i - x) / w
      size++
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
      if (y === 0) edgeTop++
      if (y === h - 1) edgeBottom++
      if (x === 0) edgeLeft++
      if (x === w - 1) edgeRight++
      // 4 neighbors
      if (x > 0 && mask[i - 1] && !labels[i - 1]) {
        labels[i - 1] = label
        stack.push(i - 1)
      }
      if (x < w - 1 && mask[i + 1] && !labels[i + 1]) {
        labels[i + 1] = label
        stack.push(i + 1)
      }
      if (y > 0 && mask[i - w] && !labels[i - w]) {
        labels[i - w] = label
        stack.push(i - w)
      }
      if (y < h - 1 && mask[i + w] && !labels[i + w]) {
        labels[i + w] = label
        stack.push(i + w)
      }
    }
    if (!best || size > best.size) {
      best = { size, minX, minY, maxX, maxY, edgeTop, edgeBottom, edgeLeft, edgeRight }
    }
  }
  return best
}

// Conservative confidence in [0,1]: redness separation (blob vs background) blended with a
// size/position plausibility bonus.
function confidenceOf(score, clean, comp, gw, gh, box) {
  // Mean score inside vs outside the component.
  let inSum = 0
  let inN = 0
  let outSum = 0
  let outN = 0
  for (let i = 0; i < score.length; i++) {
    if (clean[i]) {
      inSum += score[i]
      inN++
    } else {
      outSum += score[i]
      outN++
    }
  }
  const inMean = inN ? inSum / inN : 0
  const outMean = outN ? outSum / outN : 0
  // Separation: how strongly the blob outscores the background, normalized.
  const separation = inMean <= 0 ? 0 : clamp01((inMean - outMean) / (inMean + 1e-6))

  // Size plausibility: a believable conjunctiva band is a modest central blob, not a speck
  // and not the whole frame. Peak around 3-25% of frame area.
  const areaFrac = comp.size / (gw * gh)
  let sizeTerm
  if (areaFrac < 0.03) sizeTerm = areaFrac / 0.03
  else if (areaFrac > 0.25) sizeTerm = clamp01(1 - (areaFrac - 0.25) / 0.45)
  else sizeTerm = 1

  // Position plausibility: center of the box near the frame center is better.
  const cx = box.x + box.w / 2
  const cy = box.y + box.h / 2
  const offCenter = Math.max(Math.abs(cx - 0.5), Math.abs(cy - 0.5)) * 2 // 0 center .. 1 edge
  const posTerm = clamp01(1 - 0.6 * offCenter)

  // Weighted blend, kept conservative (cap below 1 so the UI flags it as a *proposal*).
  const raw = 0.55 * separation + 0.3 * sizeTerm + 0.15 * posTerm
  return Math.round(clamp01(raw * 0.95) * 100) / 100
}

function clamp01(v) {
  if (v < 0) return 0
  if (v > 1) return 1
  return v
}

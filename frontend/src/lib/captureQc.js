// Capture quality-control metrics — pure, DOM-free, unit-tested (captureQc.test.mjs).
//
// Auto-capture must NOT fire on a blurry, glare-blown, or badly-exposed frame (the model
// reads only color aggregates, so a bad frame silently corrupts the Hb estimate). These run
// on an ImageData-like { data:Uint8ClampedArray(RGBA), width, height } downscaled cheaply by
// the caller. Thresholds here are PROPOSED defaults — blur especially should be gated
// RELATIVELY (this frame vs a running best) in the live loop, not on an absolute floor.

// Rec. 601 luma.
function lumaAt(data, i) {
  return 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]
}

// Variance of the Laplacian over the grayscale image — the standard focus/sharpness measure.
// Higher = sharper. A flat field → ~0; high-frequency detail → large.
export function varianceOfLaplacian(imageData) {
  const { data, width: w, height: h } = imageData
  if (w < 3 || h < 3) return 0
  const gray = new Float64Array(w * h)
  for (let p = 0; p < w * h; p++) gray[p] = lumaAt(data, p * 4)
  let sum = 0
  let sumSq = 0
  let n = 0
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x
      const lap = -4 * gray[i] + gray[i - 1] + gray[i + 1] + gray[i - w] + gray[i + w]
      sum += lap
      sumSq += lap * lap
      n++
    }
  }
  if (n === 0) return 0
  const mean = sum / n
  return sumSq / n - mean * mean
}

// Fraction of pixels that read as specular glare: bright AND desaturated (near-white). Using
// min(R,G,B) high catches white blow-out while excluding bright saturated colors (e.g. a red
// eye), which are not glare.
export function glareFraction(imageData, minChannel = 230) {
  const { data, width: w, height: h } = imageData
  const total = w * h
  if (total === 0) return 0
  let glare = 0
  for (let p = 0; p < total; p++) {
    const o = p * 4
    if (Math.min(data[o], data[o + 1], data[o + 2]) > minChannel) glare++
  }
  return glare / total
}

// Mean luma plus the fraction of pixels clipped at the dark/bright extremes.
export function exposure(imageData, lowClip = 8, highClip = 247) {
  const { data, width: w, height: h } = imageData
  const total = w * h
  if (total === 0) return { meanLum: 0, clipLow: 0, clipHigh: 0 }
  let sum = 0
  let low = 0
  let high = 0
  for (let p = 0; p < total; p++) {
    const l = lumaAt(data, p * 4)
    sum += l
    if (l < lowClip) low++
    else if (l > highClip) high++
  }
  return { meanLum: sum / total, clipLow: low / total, clipHigh: high / total }
}

const QC_DEFAULTS = { minBlur: 50, maxGlare: 0.08, lumRange: [25, 230] }

// Bundle the three metrics and a boolean verdict against thresholds.
export function captureQuality(imageData, thresholds = {}) {
  const t = { ...QC_DEFAULTS, ...thresholds }
  const blur = varianceOfLaplacian(imageData)
  const glareFrac = glareFraction(imageData)
  const { meanLum, clipLow, clipHigh } = exposure(imageData)
  const ok =
    blur >= t.minBlur &&
    glareFrac <= t.maxGlare &&
    meanLum >= t.lumRange[0] &&
    meanLum <= t.lumRange[1]
  return { blur, glareFrac, meanLum, clipLow, clipHigh, ok }
}

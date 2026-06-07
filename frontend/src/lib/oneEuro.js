// One Euro filter (Casiez, Roussel & Vogel, CHI 2012) — an adaptive low-pass filter for noisy
// interactive signals. It smooths hard when the signal is slow (kills jitter -> "buttery") and
// barely at all when the signal is fast (low lag -> the overlay stays glued to the face during
// motion). That speed-vs-smoothness tradeoff is exactly what a live face-tracking overlay needs;
// a plain EMA can only be one or the other.
//
// Pure + framework-free so it can be unit-tested in node (scripts/oneeuro-smoke.mjs).

const TWO_PI = Math.PI * 2

// Smoothing factor for a first-order low-pass at the given cutoff (Hz) and timestep dt (s).
function alpha(cutoff, dt) {
  const tau = 1 / (TWO_PI * cutoff)
  return 1 / (1 + tau / dt)
}

// One Euro filter vectorized over N parallel scalar signals sharing the same parameters
// (e.g. the x of every face landmark). All time in seconds.
export class OneEuroVec {
  constructor(n, { minCutoff = 1.0, beta = 0.0, dCutoff = 1.0 } = {}) {
    this.n = n
    this.minCutoff = minCutoff
    this.beta = beta
    this.dCutoff = dCutoff
    this.xHat = new Float32Array(n) // last filtered value
    this.dxHat = new Float32Array(n) // last filtered derivative (units/s) — also used for prediction
    this.out = new Float32Array(n)
    this.started = false
  }

  setParams({ minCutoff, beta, dCutoff } = {}) {
    if (typeof minCutoff === 'number') this.minCutoff = minCutoff
    if (typeof beta === 'number') this.beta = beta
    if (typeof dCutoff === 'number') this.dCutoff = dCutoff
  }

  reset() {
    this.started = false
  }

  // values: array length n; dt: seconds since the previous filter() call (> 0).
  // First call (or dt<=0) seeds state and returns the input unchanged.
  filter(values, dt) {
    const { xHat, dxHat, out, n } = this
    if (!this.started || !(dt > 0)) {
      for (let i = 0; i < n; i++) {
        xHat[i] = values[i]
        dxHat[i] = 0
        out[i] = values[i]
      }
      this.started = true
      return out
    }
    const aD = alpha(this.dCutoff, dt)
    for (let i = 0; i < n; i++) {
      const dx = (values[i] - xHat[i]) / dt
      const dxh = dxHat[i] + aD * (dx - dxHat[i]) // low-passed derivative
      const cutoff = this.minCutoff + this.beta * Math.abs(dxh) // faster -> higher cutoff -> less lag
      const a = alpha(cutoff, dt)
      const xh = xHat[i] + a * (values[i] - xHat[i])
      dxHat[i] = dxh
      xHat[i] = xh
      out[i] = xh
    }
    return out
  }
}

// Smooths a MediaPipe landmark array ([{x,y,z}], normalized 0..1) with One Euro on x and y, plus
// an optional velocity-based forward PREDICTION (predictMs) that cancels the fixed inference lag
// so the mesh sits on the face during motion rather than trailing it. Returns a reused array.
export function makeLandmarkSmoother(count, { minCutoff = 1.5, beta = 3.0, dCutoff = 1.0, predictMs = 20 } = {}) {
  const fx = new OneEuroVec(count, { minCutoff, beta, dCutoff })
  const fy = new OneEuroVec(count, { minCutoff, beta, dCutoff })
  const bufX = new Float32Array(count)
  const bufY = new Float32Array(count)
  const out = Array.from({ length: count }, () => ({ x: 0, y: 0, z: 0 }))
  let predictSec = predictMs / 1000
  let tPrev = 0

  return {
    setParams(p = {}) {
      fx.setParams(p)
      fy.setParams(p)
      if (typeof p.predictMs === 'number') predictSec = p.predictMs / 1000
    },
    reset() {
      fx.reset()
      fy.reset()
      tPrev = 0
    },
    // landmarks: array (length <= count) of {x,y,z}; tMs: performance.now(). Returns the smoothed
    // array (length === landmarks.length); reused across calls — copy if you need to retain it.
    filter(landmarks, tMs) {
      const n = Math.min(landmarks.length, count)
      for (let i = 0; i < n; i++) {
        bufX[i] = landmarks[i].x
        bufY[i] = landmarks[i].y
      }
      const dt = tPrev ? (tMs - tPrev) / 1000 : 0
      tPrev = tMs
      const sx = fx.filter(bufX, dt)
      const sy = fy.filter(bufY, dt)
      for (let i = 0; i < n; i++) {
        out[i].x = sx[i] + fx.dxHat[i] * predictSec
        out[i].y = sy[i] + fy.dxHat[i] * predictSec
        out[i].z = landmarks[i].z || 0
      }
      out.length = n
      return out
    },
  }
}

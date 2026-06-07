// OFFLINE-MOCK FALLBACK ONLY. For a live prediction the analysis card shows the
// MODEL's real ROI features from /predict (a_mean/ei_mean/RGB_mean) — its actual
// inputs. This client-side estimate is used only when there is no backend to ask
// (the offline / forced demo mock), so the two never diverge for the real model.
// It's a rough a*/EI proxy on its own ROI, NOT the model's formula.
//
// Default ROI if the caller doesn't pass one (a centre-lower band).
const ROI = { x: 0.28, y: 0.44, w: 0.44, h: 0.2 }

// analyzeImage(dataUrl, roi?) — samples a*/EI from the given normalized ROI
// (defaults to ROI), so the on-screen swatch reflects the user-selected region.
export function analyzeImage(dataUrl, roi = ROI) {
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => {
      try {
        const W = 140
        const H = Math.max(1, Math.round((W * img.height) / img.width))
        const c = document.createElement('canvas')
        c.width = W
        c.height = H
        const ctx = c.getContext('2d', { willReadFrequently: true })
        ctx.drawImage(img, 0, 0, W, H)

        const rx = Math.round(W * roi.x)
        const ry = Math.round(H * roi.y)
        const rw = Math.max(1, Math.round(W * roi.w))
        const rh = Math.max(1, Math.round(H * roi.h))
        const d = ctx.getImageData(rx, ry, rw, rh).data

        let r = 0, g = 0, b = 0, n = 0
        for (let i = 0; i < d.length; i += 4) {
          r += d[i]
          g += d[i + 1]
          b += d[i + 2]
          n++
        }
        r /= n
        g /= n
        b /= n

        const lab = rgbToLab(r, g, b)
        const aStar = round1(lab.a) // CIELab redness — lower when paler
        // Erythema-index proxy from R/G contrast (reddish → higher).
        const ei = Math.max(0, Math.round(100 * Math.log10((r + 1) / (g + 1)) + 18))

        resolve({ r: Math.round(r), g: Math.round(g), b: Math.round(b), aStar, ei, roi })
      } catch (e) {
        resolve(fallback())
      }
    }
    img.onerror = () => resolve(fallback())
    img.src = dataUrl
  })
}

function fallback() {
  return { r: 178, g: 96, b: 101, aStar: 19.4, ei: 26, roi: ROI }
}

// --- sRGB → CIELab (D65) ---
function srgbToLinear(c) {
  c /= 255
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
}
function rgbToLab(r, g, b) {
  const R = srgbToLinear(r)
  const G = srgbToLinear(g)
  const B = srgbToLinear(b)
  let X = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047
  let Y = R * 0.2126 + G * 0.7152 + B * 0.0722
  let Z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116)
  const fx = f(X)
  const fy = f(Y)
  const fz = f(Z)
  return { L: 116 * fy - 16, a: 500 * (fx - fy), b: 200 * (fy - fz) }
}

const round1 = (x) => Math.round(x * 10) / 10

// Geometry for mapping the on-screen ROI box to pixels of the actual image.
//
// The ROI box is normalized {x,y,w,h} in fractions of the PREVIEW CONTAINER.
// The image is displayed with object-contain, so when the container's aspect
// ratio differs from the image's (e.g. a portrait photo whose preview height is
// clamped by max-height), the displayed image is letterboxed — centered and
// scaled inside the container with empty margins. Container fractions then do
// NOT equal image fractions, and a naive `box.x * naturalWidth` reads the wrong
// region. These helpers convert correctly by reconstructing the displayed
// (object-contain) rect.
//
// When the aspect ratios match, the offsets are 0 and this reduces to a plain
// fraction × natural-size mapping — so the existing webcam (landscape) path is
// unchanged.

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))

// The rect the image actually occupies inside a container under object-contain:
// scaled by the limiting dimension and centered (the rest is letterbox margin).
export function containRect(containerW, containerH, natW, natH) {
  const scale = Math.min(containerW / natW, containerH / natH)
  const dispW = natW * scale
  const dispH = natH * scale
  return { scale, dispW, dispH, offX: (containerW - dispW) / 2, offY: (containerH - dispH) / 2 }
}

// Normalized container box → integer-pixel bbox [x1,y1,x2,y2] in the image's own
// pixel space. Clamps to the image bounds, so a box dragged into a letterbox
// margin is pinned to the nearest image edge.
export function roiBoxToImagePixels(box, containerW, containerH, natW, natH) {
  const { dispW, dispH, offX, offY } = containRect(containerW, containerH, natW, natH)
  const toImgX = (px) => clamp((px - offX) / dispW, 0, 1) * natW
  const toImgY = (px) => clamp((px - offY) / dispH, 0, 1) * natH
  const x1 = Math.round(toImgX(box.x * containerW))
  const y1 = Math.round(toImgY(box.y * containerH))
  const x2 = Math.max(x1 + 1, Math.round(toImgX((box.x + box.w) * containerW)))
  const y2 = Math.max(y1 + 1, Math.round(toImgY((box.y + box.h) * containerH)))
  return [x1, y1, x2, y2]
}

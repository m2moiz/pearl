import { useRef, useEffect } from 'react'

// Draggable + resizable ROI rectangle over a still image. Works with touch and
// mouse via Pointer Events. `box` is normalized {x,y,w,h} (0..1); onChange gives
// the updated box. The parent owns the box state and converts to pixel bbox.
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))
const MIN = 0.08 // minimum box size (normalized)

const HANDLES = [
  ['nw', '-left-3 -top-3'],
  ['ne', '-right-3 -top-3'],
  ['sw', '-left-3 -bottom-3'],
  ['se', '-right-3 -bottom-3'],
]

export default function AdjustableRoi({ box, onChange, mask = null, zoom = 1 }) {
  const ref = useRef(null)
  const drag = useRef(null)
  const maskCanvasRef = useRef(null)

  // Paint the soft pink-region matte (a feathered alpha grid) into a small canvas; CSS-scaling it
  // over the region rect bilinearly smooths it into a glowing highlight of just the conjunctiva.
  useEffect(() => {
    const c = maskCanvasRef.current
    const dev = import.meta.env.DEV && typeof window !== 'undefined'
    if (!c || !mask || !mask.data) {
      if (dev) window.__pearlMaskPaint = null // no matte this capture — don't leave a stale reading
      return
    }
    c.width = mask.w
    c.height = mask.h
    const ctx = c.getContext('2d')
    const img = ctx.createImageData(mask.w, mask.h)
    for (let i = 0; i < mask.data.length; i++) {
      const o = i * 4
      img.data[o] = 255
      img.data[o + 1] = 90
      img.data[o + 2] = 120
      img.data[o + 3] = Math.round(Math.min(1, mask.data[i]) * 205)
    }
    ctx.putImageData(img, 0, 0)
    if (!dev) return
    // §3 instrumentation: record where the mask canvas landed vs the visible photo — if cssRect
    // doesn't sit inside imgRect, the object-contain letterbox is displacing the mask off the image
    // (→ Bug 1b). Read on the NEXT frame so the aspectRatio container has settled layout (a
    // synchronous read can sample pre-final rects). Inspect window.__pearlMaskPaint in the console.
    const raf = requestAnimationFrame(() => {
      const r = c.getBoundingClientRect()
      const ir = document.querySelector('img[alt="captured eye"]')?.getBoundingClientRect()
      window.__pearlMaskPaint = {
        painted: true,
        canvasWH: [c.width, c.height],
        cssRect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
        imgRect: ir ? { x: Math.round(ir.x), y: Math.round(ir.y), w: Math.round(ir.width), h: Math.round(ir.height) } : null,
      }
    })
    return () => cancelAnimationFrame(raf)
  }, [mask])

  const region = mask?.region || { x: 0, y: 0, w: 1, h: 1 }

  function begin(e, mode, corner) {
    e.preventDefault()
    e.stopPropagation()
    try {
      ref.current.setPointerCapture(e.pointerId)
    } catch {}
    drag.current = { mode, corner, sx: e.clientX, sy: e.clientY, start: { ...box }, pid: e.pointerId }
  }

  function move(e) {
    const d = drag.current
    if (!d) return
    const r = ref.current.getBoundingClientRect()
    const dx = (e.clientX - d.sx) / r.width
    const dy = (e.clientY - d.sy) / r.height
    let { x, y, w, h } = d.start
    if (d.mode === 'move') {
      x = clamp(x + dx, 0, 1 - w)
      y = clamp(y + dy, 0, 1 - h)
    } else {
      const c = d.corner
      if (c.includes('e')) w = clamp(w + dx, MIN, 1 - x)
      if (c.includes('s')) h = clamp(h + dy, MIN, 1 - y)
      if (c.includes('w')) {
        const nx = clamp(x + dx, 0, x + w - MIN)
        w += x - nx
        x = nx
      }
      if (c.includes('n')) {
        const ny = clamp(y + dy, 0, y + h - MIN)
        h += y - ny
        y = ny
      }
    }
    onChange({ x, y, w, h })
  }

  function end(e) {
    const d = drag.current
    if (!d) return
    try {
      ref.current.releasePointerCapture(d.pid)
    } catch {}
    drag.current = null
  }

  const pct = (v) => `${v * 100}%`

  return (
    <div
      ref={ref}
      className="absolute inset-0"
      style={{ touchAction: 'none' }}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
    >
      {mask && mask.data && (
        <canvas
          ref={maskCanvasRef}
          aria-hidden="true"
          className="pointer-events-none absolute"
          style={{
            left: pct(region.x),
            top: pct(region.y),
            width: pct(region.w),
            height: pct(region.h),
            opacity: 0.7,
          }}
        />
      )}
      <div
        className="absolute rounded-md border-2 border-heal-green bg-heal-green/10"
        style={{
          left: pct(box.x),
          top: pct(box.y),
          width: pct(box.w),
          height: pct(box.h),
          borderWidth: `${2 / zoom}px`, // keep the outline visually thin when the editor is zoomed
          boxShadow: '0 0 0 9999px rgba(8,16,12,0.45)',
          cursor: 'move',
          touchAction: 'none',
        }}
        onPointerDown={(e) => begin(e, 'move', null)}
      >
        <span
          className="absolute -top-6 left-0 rounded bg-heal-green px-1.5 py-0.5 text-[10px] font-bold text-white"
          style={{ transform: `scale(${1 / zoom})`, transformOrigin: 'left bottom' }}
        >
          conjunctiva
        </span>
        {HANDLES.map(([corner, posCls]) => (
          <span
            key={corner}
            onPointerDown={(e) => begin(e, 'resize', corner)}
            className={`absolute grid h-6 w-6 place-items-center ${posCls}`}
            style={{ touchAction: 'none' }}
          >
            <span
              className="h-3.5 w-3.5 rounded-full border-2 border-white bg-heal-green shadow"
              style={{ transform: `scale(${1 / zoom})` }}
            />
          </span>
        ))}
      </div>
    </div>
  )
}

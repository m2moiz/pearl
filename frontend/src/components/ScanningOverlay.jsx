import { useEffect, useRef, useState } from 'react'
import * as pdfjsLib from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { usePrefersReducedMotion } from '../lib/anim.js'
import HealyAvatar from './HealyAvatar.jsx'

// Configure the pdf.js worker for Vite (works in dev and build — Vite serves/emits
// the worker as an asset via the ?url import).
pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl

// Full-screen "scanning" loader shown WHILE /analyze-lab-report runs. It renders the
// REAL uploaded PDF's first page and sweeps a green scanner line over it. Pure
// presentation — it does not upload or analyse anything; App keeps doing that and
// dismisses this overlay when the response arrives. Falls back to a stylized
// document graphic only if the real page can't be rendered.
const STAGES = [
  'Pearl is reading the results…',
  'Scanning the lab report…',
  'Extracting the biomarkers…',
  'Making sense of the numbers…',
]

function FallbackDoc() {
  const widths = [92, 78, 88, 70, 84, 66, 90, 74, 58]
  return (
    <div className="absolute inset-0 bg-white p-6">
      <div className="h-3.5 w-2/3 rounded bg-heal-line" />
      <div className="mt-2 h-2 w-1/3 rounded bg-heal-line/70" />
      <div className="mt-6 space-y-2.5">
        {widths.map((w, i) => (
          <div key={i} className="h-2 rounded bg-heal-line/60" style={{ width: `${w}%` }} />
        ))}
      </div>
    </div>
  )
}

export default function ScanningOverlay({ file }) {
  const canvasRef = useRef(null)
  const reduced = usePrefersReducedMotion()
  const [failed, setFailed] = useState(false)
  const [stage, setStage] = useState(0)

  // Render the first page of the uploaded PDF to the canvas. On any failure
  // (non-PDF, corrupt, worker error) fall back to the stylized document.
  useEffect(() => {
    let cancelled = false
    let task
    ;(async () => {
      try {
        const data = await file.arrayBuffer()
        if (cancelled) return
        const pdf = await pdfjsLib.getDocument({ data }).promise
        if (cancelled) return
        const page = await pdf.getPage(1)
        const canvas = canvasRef.current
        if (!canvas || cancelled) return
        const base = page.getViewport({ scale: 1 })
        const scale = Math.min(2, 700 / base.width) // crisp but bounded for phones
        const viewport = page.getViewport({ scale })
        canvas.width = Math.floor(viewport.width)
        canvas.height = Math.floor(viewport.height)
        task = page.render({ canvasContext: canvas.getContext('2d'), viewport })
        await task.promise
      } catch (e) {
        if (!cancelled) setFailed(true)
      }
    })()
    return () => {
      cancelled = true
      try {
        task?.cancel()
      } catch (e) {
        /* ignore */
      }
    }
  }, [file])

  // Cycle the staged messages (held static under reduced motion).
  useEffect(() => {
    if (reduced) return
    const id = setInterval(() => setStage((s) => (s + 1) % STAGES.length), 1600)
    return () => clearInterval(id)
  }, [reduced])

  return (
    <div className="absolute inset-0 z-40 flex flex-col items-center justify-center gap-6 bg-heal-ink/95 px-6 backdrop-blur-sm">
      <div
        className="relative w-full max-w-[300px] overflow-hidden rounded-2xl bg-white shadow-lift"
        style={{ aspectRatio: '3 / 4' }}
      >
        {failed ? (
          <FallbackDoc />
        ) : (
          <canvas ref={canvasRef} className="absolute inset-0 h-full w-full bg-white object-contain" />
        )}

        {/* Green scanner sweep (skipped under reduced motion). */}
        {!reduced && (
          <div className="pearl-scan-band">
            <div className="pearl-scan-line" />
          </div>
        )}

        <div className="pointer-events-none absolute inset-0 rounded-2xl ring-1 ring-inset ring-heal-green/20" />
      </div>

      <div className="flex items-center gap-2.5">
        <HealyAvatar mood="caring" size={32} ring={false} />
        <p className="text-[14px] font-semibold text-white/95">{STAGES[stage]}</p>
      </div>
    </div>
  )
}

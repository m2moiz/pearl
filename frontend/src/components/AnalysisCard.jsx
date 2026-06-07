import { useEffect, useState } from 'react'

// The "AI is looking at your eye" beat: the captured photo with the conjunctiva ROI
// locked and a scan sweep. The raw a*/EI tiles were removed as the headline — the
// per-feature breakdown now lives in the collapsible "Why this estimate" panel,
// driven by the backend's Shapley explanation.
export default function AnalysisCard({ image, roi = { x: 0.28, y: 0.42, w: 0.44, h: 0.2 } }) {
  const [stage, setStage] = useState(0) // 0 detecting · 1 locked
  useEffect(() => {
    const t = setTimeout(() => setStage(1), 650)
    return () => clearTimeout(t)
  }, [])

  const status = stage === 0 ? 'Detecting palpebral conjunctiva…' : 'Reading colour from the selected region'

  return (
    <div className="animate-rise w-full overflow-hidden rounded-3xl border border-heal-line bg-card shadow-lift">
      <div className="flex items-center justify-between px-5 pt-4">
        <p className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-heal-muted">Analyzing · Tier 1</p>
        <span className="flex items-center gap-1.5 text-[11px] font-semibold text-heal-greenDark">
          <span className="h-1.5 w-1.5 animate-ping rounded-full bg-heal-green" />
          {status}
        </span>
      </div>

      {/* Square + circular to match the capture editor. The captured still is square, so a square
          container with object-cover maps the ROI 1:1 — the box aligns instead of shifting. */}
      <div className="relative mx-auto mb-5 mt-3 aspect-square w-[78%] max-w-[18rem] overflow-hidden rounded-full bg-heal-ink/90 ring-1 ring-heal-line">
        <img src={image} alt="eye analysis" className="h-full w-full object-cover" />
        <div className="absolute inset-0 bg-heal-ink/15" />

        {stage === 0 && (
          <div
            className="pointer-events-none absolute inset-x-0"
            style={{
              height: '14%',
              background: 'linear-gradient(180deg, transparent, rgba(45,182,110,0.55), transparent)',
              animation: 'scanline 0.65s ease-in-out',
            }}
          />
        )}

        <div
          className={`absolute rounded-md border-2 border-heal-green transition-opacity duration-300 ${
            stage >= 1 ? 'opacity-100' : 'opacity-0'
          }`}
          style={{
            left: `${roi.x * 100}%`,
            top: `${roi.y * 100}%`,
            width: `${roi.w * 100}%`,
            height: `${roi.h * 100}%`,
            boxShadow: '0 0 0 9999px rgba(8,16,12,0.28)',
          }}
        >
          {['left-[-3px] top-[-3px]', 'right-[-3px] top-[-3px]', 'left-[-3px] bottom-[-3px]', 'right-[-3px] bottom-[-3px]'].map(
            (p, i) => (
              <span key={i} className={`absolute h-2 w-2 rounded-[1px] bg-heal-green ${p}`} />
            ),
          )}
          <span className="absolute -top-5 left-0 rounded bg-heal-green px-1.5 py-0.5 text-[9px] font-bold text-white">
            conjunctiva
          </span>
        </div>
      </div>
    </div>
  )
}

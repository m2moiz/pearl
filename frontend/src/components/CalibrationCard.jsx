import { useEffect, useState } from 'react'
import { hb as fmtHb } from '../lib/format.js'
import { useCountUp, usePrefersReducedMotion } from '../lib/anim.js'

// g/dL scale geometry (same as ResultCard) — presentation only; colours the moving
// dot by where the displayed value sits relative to the backend cutoff. Nothing is
// re-derived as a decision.
const LO = 6
const HI = 18
const pctScale = (v) => Math.max(0, Math.min(100, ((Number(v) - LO) / (HI - LO)) * 100))
const zoneColor = (v, thr, margin) => (v < thr ? '#D9626B' : v < thr + Number(margin || 0) ? '#E8A33D' : '#1E9E5B')

// Renders the backend's blended calibration result. MAIN UI: the calibrated_Hb +
// a simple "calibrated for future screenings" line. The weighted-blend method is
// hidden behind a subtle "i" tooltip — never shown in the main view, and never
// computed on the client.
export default function CalibrationCard({ calibratedHb, note, method, cameraHb, threshold, refer_margin = 1 }) {
  const [info, setInfo] = useState(false)
  const reduced = usePrefersReducedMotion()
  // The wow moment: the number animates FROM the raw camera estimate TO the
  // calibrated value (a plain count-up from 0 when there's no estimate, e.g. in records).
  const target = Number(calibratedHb)
  const shown = useCountUp(target, { from: cameraHb != null ? Number(cameraHb) : 0, duration: 900 })
  const [mounted, setMounted] = useState(false)
  useEffect(() => {
    const r = requestAnimationFrame(() => setMounted(true))
    return () => cancelAnimationFrame(r)
  }, [])
  const entered = reduced || mounted

  const hasScale = cameraHb != null && threshold != null
  const t = hasScale ? pctScale(threshold) : null
  const tm = hasScale ? pctScale(Number(threshold) + Number(refer_margin || 0)) : null
  const dotColor = hasScale ? zoneColor(shown, Number(threshold), refer_margin) : '#1E9E5B'

  return (
    <div className="animate-rise w-full overflow-hidden rounded-3xl border border-heal-line bg-card shadow-lift">
      <div className="p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="grid h-7 w-7 place-items-center rounded-full bg-heal-mint text-heal-greenDark">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                <path d="M12 3v18M5 8l7-5 7 5M5 16l7 5 7-5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </span>
            <p className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-heal-muted">Personal calibration</p>
          </div>
          {method && (
            <button
              type="button"
              onClick={() => setInfo((v) => !v)}
              aria-label="How this was calculated"
              aria-expanded={info}
              className={`grid h-6 w-6 place-items-center rounded-full border text-[11px] font-bold italic transition ${
                info ? 'border-heal-green bg-heal-mint text-heal-greenDark' : 'border-heal-line text-heal-muted hover:bg-heal-mint'
              }`}
            >
              i
            </button>
          )}
        </div>

        <div className="mt-3 flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <span className="text-[40px] font-extrabold leading-none tabular-nums text-heal-ink">
            {shown.toFixed(1)}
          </span>
          <span className="text-sm font-bold text-heal-muted">g/dL</span>
          <span className="ml-1 rounded-full bg-heal-green/12 px-2.5 py-1 text-[11px] font-bold text-heal-greenDark">
            calibrated
          </span>
        </div>

        {hasScale && (
          <div className="mt-4">
            <div className="relative h-2.5 rounded-full bg-heal-line/50">
              <div className="absolute inset-y-0 left-0 rounded-l-full bg-heal-rose/25" style={{ width: `${t}%` }} />
              <div className="absolute inset-y-0 bg-heal-amber/30" style={{ left: `${t}%`, width: `${Math.max(0, tm - t)}%` }} />
              <div className="absolute inset-y-0 right-0 rounded-r-full bg-heal-green/30" style={{ left: `${tm}%` }} />
              {/* cutoff tick */}
              <div className="absolute -top-1 h-[18px] w-[2px] -translate-x-1/2 rounded-full bg-heal-ink/55" style={{ left: `${t}%` }} />
              {/* faint camera-estimate origin */}
              <div
                className="absolute top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-heal-ink/25"
                style={{ left: `${pctScale(cameraHb)}%` }}
              />
              {/* calibrated dot — slides from the camera estimate and recolours by zone */}
              <div
                className="absolute top-1/2 h-[18px] w-[18px] -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-white"
                style={{
                  left: `${pctScale(shown)}%`,
                  background: dotColor,
                  boxShadow: `0 0 0 4px ${dotColor}22, 0 2px 6px rgba(22,36,29,0.18)`,
                  opacity: entered ? 1 : 0,
                  transition: reduced ? 'none' : 'background-color 400ms ease, opacity 300ms ease-out',
                }}
              />
            </div>
            <div className="relative mt-2 h-4 text-[10px] font-semibold text-heal-muted">
              <span className="absolute left-0">{LO}</span>
              <span className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: `${t}%` }}>
                cutoff {Number(threshold).toFixed(1)}
              </span>
              <span className="absolute right-0">{HI} g/dL</span>
            </div>
          </div>
        )}

        <p className="mt-2 text-[12.5px] leading-relaxed text-heal-muted">
          {note || "Calibrated to this resident's device reading."}
        </p>

        {info && method && (
          <div className="animate-rise mt-3 rounded-2xl bg-paper/70 px-3.5 py-2.5 text-[11.5px] leading-snug text-heal-muted ring-1 ring-heal-line">
            Weighted blend:{' '}
            <b className="text-heal-ink">{Math.round((method.device_weight ?? 0) * 100)}% device</b>
            {method.device_Hb != null && ` (${fmtHb(method.device_Hb)})`} +{' '}
            <b className="text-heal-ink">{Math.round((method.camera_weight ?? 0) * 100)}% camera</b>
            {method.camera_Hb != null && ` (${fmtHb(method.camera_Hb)})`}.
          </div>
        )}
      </div>
    </div>
  )
}

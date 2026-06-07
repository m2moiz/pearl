import { useEffect, useState } from 'react'
import { useCountUp, usePrefersReducedMotion } from '../lib/anim.js'

// Visualizes a hemoglobin result on a g/dL scale. The verdict (from the API) drives
// the colour, the chip label, and the marker; the scale is split into low / borderline
// / clear zones using the API's threshold and refer_margin. Nothing is re-derived.
//   variant "camera": estimate WITH an uncertainty band (hb_std).
//   variant "final":  the device-confirmed value (single marker, no band).
const LO = 6
const HI = 18
const pct = (v) => Math.max(0, Math.min(100, ((Number(v) - LO) / (HI - LO)) * 100))

const VERDICT = {
  low: {
    color: '#D9626B',
    accent: 'text-heal-rose',
    chip: 'bg-heal-rose/15 text-heal-rose',
    camera: 'Low — confirm with device',
    final: 'Low — refer to lab',
  },
  borderline: {
    color: '#E8A33D',
    accent: 'text-heal-amber',
    chip: 'bg-heal-amber/15 text-heal-amber',
    camera: 'Borderline — confirm with device',
    final: 'Borderline — refer to lab',
  },
  clear: {
    color: '#1E9E5B',
    accent: 'text-heal-greenDark',
    chip: 'bg-heal-green/15 text-heal-greenDark',
    camera: 'Looks normal',
    final: 'Looks normal',
  },
}

export default function ResultCard({
  variant = 'camera',
  hb,
  band = 0,
  verdict = 'clear',
  confidence,
  threshold,
  refer_margin = 1,
  title,
  subtitle,
  source,
}) {
  const cfg = VERDICT[verdict] || VERDICT.clear
  const label = variant === 'final' ? cfg.final : cfg.camera

  // Presentation-only: count the hero number up from 0 and slide the dot with it.
  const reduced = usePrefersReducedMotion()
  const shownHb = useCountUp(Number(hb), { from: 0, duration: 800 })
  const [mounted, setMounted] = useState(false)
  useEffect(() => {
    const r = requestAnimationFrame(() => setMounted(true))
    return () => cancelAnimationFrame(r)
  }, [])
  const entered = reduced || mounted

  const mid = pct(shownHb)
  const lo = pct(hb - band)
  const hi = pct(hb + band)
  const t = threshold != null ? pct(threshold) : null
  const tm = threshold != null ? pct(Number(threshold) + Number(refer_margin || 0)) : null

  return (
    <div className="animate-rise w-full overflow-hidden rounded-3xl border border-heal-line bg-card shadow-lift">
      <div className="p-5">
        <p className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-heal-muted">{title}</p>
        <div className="mt-1.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className={`text-[40px] font-extrabold leading-none tabular-nums ${cfg.accent}`}>
            {shownHb.toFixed(1)}
          </span>
          <span className="text-sm font-bold text-heal-muted">g/dL</span>
        </div>
        {/* Verdict on its own row so the full referral label never clips. */}
        <div className="mt-2.5">
          <span
            className={`inline-block rounded-full px-3 py-1 text-[12px] font-bold ${cfg.chip}`}
            style={{
              opacity: entered ? 1 : 0,
              transform: entered ? 'scale(1)' : 'scale(0.92)',
              transformOrigin: 'left center',
              transition: reduced ? 'none' : 'opacity 320ms ease-out, transform 320ms cubic-bezier(0.22,1,0.36,1)',
            }}
          >
            {label}
          </span>
        </div>
        {subtitle && <p className="mt-2 text-[12px] font-medium text-heal-muted">{subtitle}</p>}

        {/* Scale: low (red) · borderline (amber) · clear (green) */}
        <div className="mt-6 mb-1">
          <div className="relative h-2.5 rounded-full bg-heal-line/50">
            {t != null && (
              <>
                <div className="absolute inset-y-0 left-0 rounded-l-full bg-heal-rose/25" style={{ width: `${t}%` }} />
                <div className="absolute inset-y-0 bg-heal-amber/30" style={{ left: `${t}%`, width: `${Math.max(0, tm - t)}%` }} />
                <div className="absolute inset-y-0 right-0 rounded-r-full bg-heal-green/30" style={{ left: `${tm}%` }} />
              </>
            )}

            {/* uncertainty band (camera only) */}
            {variant === 'camera' && band > 0 && (
              <div
                className="absolute top-1/2 h-3 -translate-y-1/2 rounded-full ring-1 ring-inset ring-heal-ink/10"
                style={{ left: `${lo}%`, width: `${Math.max(2, hi - lo)}%`, background: 'rgba(22,36,29,0.14)' }}
              />
            )}

            {/* cutoff tick */}
            {t != null && (
              <div className="absolute -top-1 h-[18px] w-[2px] -translate-x-1/2 rounded-full bg-heal-ink/55" style={{ left: `${t}%` }} />
            )}

            {/* value marker (slides in with the count-up; colour transitions) */}
            <div
              className="absolute top-1/2 h-[20px] w-[20px] -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-white"
              style={{
                left: `${mid}%`,
                background: cfg.color,
                boxShadow: `0 0 0 4px ${cfg.color}22, 0 2px 6px rgba(22,36,29,0.18)`,
                opacity: entered ? 1 : 0,
                transition: reduced ? 'none' : 'background-color 400ms ease, box-shadow 400ms ease, opacity 300ms ease-out',
              }}
            />
          </div>

          <div className="relative mt-2 h-4 text-[10px] font-semibold text-heal-muted">
            <span className="absolute left-0">{LO}</span>
            {t != null && (
              <span className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: `${t}%` }}>
                cutoff {Number(threshold).toFixed(1)}
              </span>
            )}
            <span className="absolute right-0">{HI} g/dL</span>
          </div>
        </div>
      </div>
    </div>
  )
}

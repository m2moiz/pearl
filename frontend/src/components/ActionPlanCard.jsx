import { useEffect, useState } from 'react'

// Personalized 1-month action plan rendered as 4 distinct, magazine-like category
// CARDS (Nutrition · Exercise · Sleep · Supplements) that "deal in" with a staggered
// reveal. Content is ONLY the backend's returned strings — nothing is invented.
// Empty categories are omitted; all-empty shows a graceful note.
const CATS = [
  {
    key: 'nutrition',
    label: 'Nutrition',
    color: '#1E9E5B',
    tint: 'rgba(45,182,110,0.10)',
    icon: (
      <>
        <path d="M11 20A7 7 0 0 1 4 13C4 8 8 4 20 4c0 12-4 16-9 16Z" />
        <path d="M4 13c4 0 7 3 8 7" />
      </>
    ),
  },
  {
    key: 'exercise',
    label: 'Exercise',
    color: '#3E94A6',
    tint: 'rgba(79,182,201,0.12)',
    icon: <path d="M6 7v10M3 9.5v5M18 7v10M21 9.5v5M6 12h12" />,
  },
  {
    key: 'sleep',
    label: 'Sleep',
    color: '#5B6BA8',
    tint: 'rgba(91,107,168,0.12)',
    icon: <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" />,
  },
  {
    key: 'supplements',
    label: 'Supplements',
    color: '#C0801C',
    tint: 'rgba(232,163,61,0.14)',
    icon: (
      <>
        <path d="M10.5 20.5a4.95 4.95 0 0 1-7-7l6-6a4.95 4.95 0 0 1 7 7Z" />
        <path d="M8.5 8.5l7 7" />
      </>
    ),
  },
]

const STAGGER = 180 // ms between each card fading in (top → bottom, ~1s for header + 4)

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(false)
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const on = () => setReduced(!!mq.matches)
    on()
    mq.addEventListener?.('change', on)
    return () => mq.removeEventListener?.('change', on)
  }, [])
  return reduced
}

export default function ActionPlanCard({ plan = {}, mensaUsed }) {
  const reduced = usePrefersReducedMotion()
  const [shown, setShown] = useState(false)
  useEffect(() => {
    if (reduced) {
      setShown(true)
      return
    }
    // Double rAF: let the opacity-0 / shifted-down state PAINT first, then flip to
    // shown — otherwise the browser can batch both frames and skip the transition.
    let r2 = 0
    const r1 = requestAnimationFrame(() => {
      r2 = requestAnimationFrame(() => setShown(true))
    })
    return () => {
      cancelAnimationFrame(r1)
      if (r2) cancelAnimationFrame(r2)
    }
  }, [reduced])

  // Show at most the first 3 backend recommendations per category. >3 → first 3;
  // ≤3 → show what's there; empty categories are dropped (no placeholder bullets).
  const MAX_PER_CAT = 3
  const cards = CATS.map((c) => ({
    ...c,
    items: (Array.isArray(plan[c.key]) ? plan[c.key].filter(Boolean) : []).slice(0, MAX_PER_CAT),
  })).filter((c) => c.items.length)

  // Staggered fade/slide-up. Header is index 0; cards follow at 1..n.
  const reveal = (i) =>
    reduced
      ? undefined
      : {
          opacity: shown ? 1 : 0,
          transform: shown ? 'translateY(0)' : 'translateY(16px)',
          transition: `opacity 520ms ease-out ${i * STAGGER}ms, transform 620ms cubic-bezier(0.22,1,0.36,1) ${i * STAGGER}ms`,
          willChange: 'opacity, transform',
        }

  return (
    <div className="w-full space-y-2.5">
      {/* Header */}
      <div className="px-1" style={reveal(0)}>
        <p className="text-[15px] font-extrabold tracking-tight text-heal-ink">This resident's 1-month plan</p>
      </div>

      {/* Category cards */}
      {cards.map((c, idx) => (
        <div
          key={c.key}
          style={reveal(idx + 1)}
          className="overflow-hidden rounded-3xl border border-heal-line bg-card shadow-soft"
        >
          <div className="flex items-center gap-2.5 px-4 py-3" style={{ background: c.tint }}>
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-2xl text-white" style={{ background: c.color }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                {c.icon}
              </svg>
            </span>
            <div className="leading-tight">
              <p className="text-[13.5px] font-extrabold text-heal-ink">{c.label}</p>
              <p className="text-[10.5px] font-bold" style={{ color: c.color }}>
                {c.items.length} {c.items.length === 1 ? 'tip' : 'tips'}
              </p>
            </div>
          </div>

          <ul className="space-y-2.5 px-4 py-3.5">
            {c.items.map((it, i) => (
              <li key={i} className="flex gap-2.5 text-[12.5px] leading-snug text-heal-ink">
                <span className="mt-[1px] shrink-0" style={{ color: c.color }}>
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M5 13l4 4L19 7" />
                  </svg>
                </span>
                <span>{it}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}

      {cards.length === 0 && (
        <div className="rounded-3xl border border-heal-line bg-card px-5 py-4 shadow-soft" style={reveal(1)}>
          <p className="text-[12.5px] text-heal-muted">No action items were returned.</p>
        </div>
      )}
    </div>
  )
}

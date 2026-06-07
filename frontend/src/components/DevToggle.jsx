import { useState } from 'react'

// Discreet on-stage control.
//  • Live  → use the backend's real model (default).
//  • Anemic / Normal → force a clean canned ending (stage safety) — bypasses the
//    real model and the device prefill follows the scenario.
// Collapsed to a tiny dot; click to expand.
const OPTS = [
  { key: 'live', label: 'Live' },
  { key: 'anemic', label: 'Anemic' },
  { key: 'normal', label: 'Normal' },
]
const DOT = { live: '#2DB66E', anemic: '#E8A33D', normal: '#2DB66E' }

export default function DevToggle({ scenario, onChange, disabled }) {
  const [open, setOpen] = useState(false)

  return (
    <div className="fixed bottom-4 left-4 z-50 select-none">
      {open ? (
        <div className="flex items-center gap-1 rounded-full border border-heal-line bg-card/95 p-1 shadow-lift backdrop-blur">
          {OPTS.map((o) => (
            <button
              key={o.key}
              type="button"
              disabled={disabled}
              onClick={() => onChange(o.key)}
              className={`rounded-full px-3 py-1 text-[12px] font-semibold transition ${
                scenario === o.key ? 'bg-heal-green text-white' : 'text-heal-muted hover:bg-heal-mint'
              } disabled:opacity-40`}
            >
              {o.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="ml-0.5 grid h-6 w-6 place-items-center rounded-full text-heal-muted hover:bg-heal-mint"
            aria-label="Collapse demo control"
          >
            ×
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          title="Demo scenario"
          className="grid h-7 w-7 place-items-center rounded-full border border-heal-line bg-card/80 shadow-soft backdrop-blur
                     transition hover:scale-105"
          aria-label="Open demo scenario control"
        >
          <span className="h-2.5 w-2.5 rounded-full" style={{ background: DOT[scenario] || '#2DB66E' }} />
        </button>
      )}
    </div>
  )
}

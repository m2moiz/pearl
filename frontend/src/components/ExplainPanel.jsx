import { useEffect, useRef, useState } from 'react'

// "Why this estimate" — an ANIMATED contribution waterfall built ENTIRELY from the
// backend's `explanation` (exact Shapley): baseline_hb → signed bucket bars → final_hb.
// Nothing is recomputed on the client; the bars and numbers ARE the backend's values,
// just revealed in sequence (cumulative: redness → brightness → saturation_hue). The
// hero readout tweens between the backend's cumulative points purely for show; it
// lands on final_hb exactly. Expanded by default for live demos. Hidden if null.
const GROUP_LABEL = { redness: 'Redness', brightness: 'Brightness', saturation_hue: 'Colour' }
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ')
const round2 = (d) => Math.round(Number(d) * 100) / 100
const isZero = (d) => Math.abs(round2(d)) < 0.005
const fmtHb = (v) => Number(v).toFixed(2)
const fmtDelta = (d) => {
  const r = round2(d)
  if (isZero(r)) return '0'
  return `${r > 0 ? '+' : '−'}${Math.abs(r).toFixed(2)}`
}

const START_DELAY = 280 // baseline sits a beat before the first bar
const STEP_MS = 320 // gap between each bar revealing (~250–350ms)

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

export default function ExplainPanel({ explanation, confidence }) {
  const reduced = usePrefersReducedMotion()
  const [open, setOpen] = useState(false) // collapsed by default — tap the header to expand
  const [runId, setRunId] = useState(0) // bump to replay
  const [revealed, setRevealed] = useState(0) // 0 = baseline only; k = k bars shown

  const contribs = explanation?.contributions || []
  const barContribs = contribs.filter((c) => c.group !== 'demographics')
  const N = barContribs.length

  // Drive the reveal sequence. Re-runs on open/replay; reduced-motion jumps to the end.
  useEffect(() => {
    if (!open) return
    if (reduced) {
      setRevealed(N)
      return
    }
    setRevealed(0)
    const timers = []
    for (let i = 1; i <= N; i++) timers.push(setTimeout(() => setRevealed(i), START_DELAY + i * STEP_MS))
    return () => timers.forEach(clearTimeout)
  }, [open, runId, reduced, N])

  const baseline = Number(explanation?.baseline_hb ?? 0)
  const final = Number(explanation?.final_hb ?? 0)
  const demo = contribs.find((c) => c.group === 'demographics')

  // Cumulative walk from baseline using the REAL signed deltas. Snap the last point
  // to the backend's final_hb (deltas sum to it exactly — this just kills float ε).
  let run = baseline
  const steps = barContribs.map((c, i) => {
    const from = run
    const to = i === N - 1 ? final : run + round2(c.delta)
    run = to
    return { group: c.group, delta: round2(c.delta), from, to }
  })

  // Shared axis spanning the whole walk.
  const allVals = [baseline, final, ...steps.flatMap((s) => [s.from, s.to])]
  const lo = Math.min(...allVals) - 0.4
  const hi = Math.max(...allVals) + 0.4
  const span = hi - lo || 1
  const pct = (v) => ((v - lo) / span) * 100

  // Hero running total: the backend cumulative reached so far (baseline → … → final).
  const heroTarget = revealed <= 0 ? baseline : revealed >= N ? final : steps[revealed - 1].to

  if (!explanation) return null

  function replay(e) {
    e?.stopPropagation()
    if (!open) setOpen(true)
    setRunId((n) => n + 1)
  }

  const fadeMs = reduced ? 0 : 240

  return (
    <div className="w-full overflow-hidden rounded-3xl border border-heal-line bg-card shadow-soft">
      {/* Header — title toggles; replay + chevron are separate controls. */}
      <div className="flex items-center justify-between gap-2 px-5 py-3.5">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="flex flex-1 items-center gap-2 text-left"
        >
          <span className="grid h-6 w-6 place-items-center rounded-full bg-heal-mint text-heal-greenDark">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
              <path d="M4 20V4M4 20h16M8 16l3-4 3 2 4-7" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
          <span className="text-[13px] font-bold text-heal-ink">Why this estimate</span>
        </button>
        <div className="flex items-center gap-0.5">
          {open && (
            <button
              type="button"
              onClick={replay}
              aria-label="Replay animation"
              title="Replay"
              className="grid h-7 w-7 place-items-center rounded-full text-heal-muted transition hover:bg-heal-mint hover:text-heal-greenDark active:scale-90"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                <path d="M3 12a9 9 0 1 0 2.6-6.3" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M3 4v4h4" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          )}
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-label={open ? 'Collapse' : 'Expand'}
            className="grid h-7 w-7 place-items-center rounded-full text-heal-muted transition hover:bg-heal-mint"
          >
            <svg
              className={`transition-transform duration-300 ${open ? 'rotate-180' : ''}`}
              width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"
            >
              <path d="M6 9l6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </div>
      </div>

      {/* Smooth height animation via grid-rows 0fr→1fr. */}
      <div
        className="grid transition-[grid-template-rows] duration-300 ease-out"
        style={{ gridTemplateRows: open ? '1fr' : '0fr', transition: reduced ? 'none' : undefined }}
      >
        <div className="overflow-hidden">
          <div className="px-5 pb-5">
            {/* Hero running total — counts from baseline toward the raw estimate. */}
            <div className="mb-3 flex items-end justify-between">
              <div className="leading-tight">
                <p className="text-[10px] font-bold uppercase tracking-wide text-heal-muted">Raw model estimate</p>
                <p className="text-[11px] text-heal-muted">building from baseline {fmtHb(baseline)}</p>
              </div>
              <div className="text-right leading-none">
                <HeroReadout target={heroTarget} enabled={open && !reduced} />
                <span className="ml-1 text-[12px] font-semibold text-heal-muted">g/dL</span>
              </div>
            </div>

            {/* The waterfall. */}
            <div className="space-y-1.5">
              <MarkerRow label="Baseline" value={baseline} pct={pct} />
              {steps.map((s, i) => (
                <BarRow
                  key={i}
                  label={GROUP_LABEL[s.group] || cap(s.group)}
                  delta={s.delta}
                  from={s.from}
                  to={s.to}
                  pct={pct}
                  shown={revealed >= i + 1}
                  fadeMs={fadeMs}
                  reduced={reduced}
                />
              ))}
              <MarkerRow label="Raw estimate" value={final} pct={pct} accent shown={revealed >= N} fadeMs={fadeMs} />
            </div>

            {demo && (
              <div
                className="mt-3 rounded-2xl bg-paper/60 px-3.5 py-2.5 ring-1 ring-heal-line"
                style={{ opacity: revealed >= N ? 1 : 0.35, transition: reduced ? 'none' : 'opacity 300ms ease-out' }}
              >
                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-semibold text-heal-muted">Demographics</span>
                  <span className="text-[12px] font-bold tabular-nums text-heal-muted/50">0</span>
                </div>
                <p className="mt-0.5 text-[11px] leading-snug text-heal-muted">
                  {demo.note || "Doesn't affect the estimate — sets the referral threshold."}
                </p>
              </div>
            )}

            <p className="mt-3 text-[11px] leading-snug text-heal-muted">
              Single-image estimate is coarse (±~2 g/dL). The finger-prick device confirms and calibrates it to this resident.{' '}
              <span className="text-heal-muted/80">These bars explain the raw model output (before personal calibration).</span>
            </p>

            <div className="mt-3 flex items-center justify-between border-t border-heal-line pt-2.5">
              <span className="flex items-center gap-1.5 text-[11px] font-semibold text-heal-greenDark">
                <span className="h-1.5 w-1.5 rounded-full bg-heal-green" />
                live model
              </span>
              {confidence != null && (
                <span className="text-[11px] font-medium text-heal-muted">
                  Model confidence <b className="text-heal-ink">{Math.round(Number(confidence) * 100)}%</b>
                </span>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

// Isolated rAF count-up so only the number re-renders each frame (phone-friendly).
function HeroReadout({ target, enabled }) {
  const v = useTween(target, enabled)
  return <span className="text-[26px] font-extrabold tabular-nums text-heal-ink">{fmtHb(v)}</span>
}

function useTween(target, enabled, duration = 340) {
  const [val, setVal] = useState(target)
  const fromRef = useRef(target)
  const rafRef = useRef(0)
  const startRef = useRef(0)
  useEffect(() => {
    if (!enabled) {
      fromRef.current = target
      setVal(target)
      return
    }
    cancelAnimationFrame(rafRef.current)
    startRef.current = 0
    const from = fromRef.current
    const tick = (ts) => {
      if (!startRef.current) startRef.current = ts
      const t = Math.min(1, (ts - startRef.current) / duration)
      const e = 1 - Math.pow(1 - t, 3) // easeOutCubic
      const next = from + (target - from) * e
      fromRef.current = next
      setVal(next)
      if (t < 1) rafRef.current = requestAnimationFrame(tick)
      else fromRef.current = target
    }
    rafRef.current = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafRef.current)
  }, [target, enabled, duration])
  return enabled ? val : target
}

// Baseline / Raw-estimate marker: a tick on the shared axis + the exact backend value.
function MarkerRow({ label, value, pct, accent, shown = true, fadeMs = 0 }) {
  return (
    <div className="flex items-center gap-2">
      <span className={`w-[70px] shrink-0 text-[11.5px] font-extrabold ${accent ? 'text-heal-greenDark' : 'text-heal-ink'}`}>
        {label}
      </span>
      <div className="relative h-5 flex-1 rounded-md bg-heal-line/25">
        <div
          className={`absolute top-0 h-full w-[2.5px] -translate-x-1/2 rounded ${accent ? 'bg-heal-greenDark' : 'bg-heal-ink/55'}`}
          style={{ left: `${pct(value)}%`, opacity: shown ? 1 : 0, transition: fadeMs ? `opacity ${fadeMs}ms ease-out` : 'none' }}
        />
      </div>
      <span
        className={`w-[52px] shrink-0 text-right text-[11.5px] font-extrabold tabular-nums ${accent ? 'text-heal-greenDark' : 'text-heal-ink'}`}
        style={{ opacity: shown ? 1 : 0, transition: fadeMs ? `opacity ${fadeMs}ms ease-out` : 'none' }}
      >
        {fmtHb(value)}
      </span>
    </div>
  )
}

// One contribution: a floating bar on the axis that grows in (left→right for +, right→left
// for −), green/up or red/down, with the signed delta fading in beside it.
function BarRow({ label, delta, from, to, pct, shown, fadeMs, reduced }) {
  const zero = isZero(delta)
  const color = zero ? '#6B7568' : delta > 0 ? '#1E9E5B' : '#D9626B'
  const left = pct(Math.min(from, to))
  const width = Math.max(1.4, pct(Math.max(from, to)) - pct(Math.min(from, to)))
  const origin = delta >= 0 ? 'left' : 'right'
  return (
    <div className="flex items-center gap-2">
      <span className="w-[70px] shrink-0 text-[11.5px] font-semibold text-heal-muted">{label}</span>
      <div className="relative h-5 flex-1 overflow-hidden rounded-md bg-heal-line/25">
        <div
          className="absolute top-1/2 h-3 -translate-y-1/2 rounded-[3px]"
          style={{
            left: `${left}%`,
            width: `${width}%`,
            background: color,
            transformOrigin: origin,
            transform: shown ? 'scaleX(1)' : 'scaleX(0)',
            opacity: shown ? 1 : 0,
            transition: reduced
              ? 'none'
              : 'transform 360ms cubic-bezier(0.22,1,0.36,1), opacity 200ms ease-out',
          }}
        />
      </div>
      <span
        className="flex w-[52px] shrink-0 items-center justify-end gap-0.5 text-[11.5px] font-bold tabular-nums"
        style={{
          color,
          opacity: shown ? 1 : 0,
          transform: shown ? 'translateY(0)' : 'translateY(3px)',
          transition: reduced ? 'none' : `opacity ${fadeMs}ms ease-out, transform ${fadeMs}ms ease-out`,
        }}
      >
        {!zero && (
          <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2">
            {delta > 0 ? (
              <path d="M6 15l6-6 6 6" strokeLinecap="round" strokeLinejoin="round" />
            ) : (
              <path d="M6 9l6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
            )}
          </svg>
        )}
        {fmtDelta(delta)}
      </span>
    </div>
  )
}

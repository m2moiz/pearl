import { statusMeta, rangeScale } from '../lib/biomarkers.js'

// One out-of-range/borderline marker as a horizontal scale: the reference range as
// green, borderline bands amber, out-of-range red, and the resident's value as a
// dot. Geometry comes from the backend's numeric reference_low / reference_high
// (never from splitting the reference_range string). Falls back to a plain
// value+range row when there's no numeric value/bound. reference_range is shown as
// the display label only.
const RED = 'rgba(217,98,107,0.55)'
const AMBER = 'rgba(232,163,61,0.6)'
const GREEN = 'rgba(45,182,110,0.5)'

export default function BiomarkerScale({ name, value, unit, reference_range, reference_low, reference_high, status }) {
  const meta = statusMeta(status)
  const m = rangeScale(value, reference_low, reference_high)

  return (
    <div className="flex items-center gap-3">
      <div className="w-[82px] shrink-0">
        <p className="truncate text-[12px] font-semibold leading-tight text-heal-ink">{name}</p>
        {status && (
          <p className="text-[10px] font-bold capitalize" style={{ color: meta.color }}>
            {status}
          </p>
        )}
      </div>

      <div className="min-w-0 flex-1">
        {m ? (
          <>
            <div className="relative h-2.5 overflow-hidden rounded-full bg-heal-line/40">
              <Seg from={0} to={m.a} color={RED} />
              <Seg from={m.a} to={m.b} color={AMBER} />
              <Seg from={m.b} to={m.c} color={GREEN} />
              <Seg from={m.c} to={m.d} color={AMBER} />
              <Seg from={m.d} to={100} color={RED} />
              <span
                className="absolute top-1/2 h-[14px] w-[14px] -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white"
                style={{ left: `${m.pVal}%`, background: meta.dot, boxShadow: '0 1px 3px rgba(22,36,29,0.28)' }}
              />
            </div>
            <p className="mt-0.5 text-[9px] font-medium text-heal-muted">ref {reference_range || '—'}</p>
          </>
        ) : (
          <p className="text-[10.5px] text-heal-muted">ref {reference_range || '—'}</p>
        )}
      </div>

      <div className="w-[50px] shrink-0 text-right leading-tight">
        <span className="text-[13px] font-bold tabular-nums" style={{ color: meta.color }}>
          {value}
        </span>
        {unit && <span className="block text-[9.5px] text-heal-muted">{unit}</span>}
      </div>
    </div>
  )
}

function Seg({ from, to, color }) {
  const w = Math.max(0, to - from)
  if (w <= 0) return null
  return <div className="absolute inset-y-0" style={{ left: `${from}%`, width: `${w}%`, background: color }} />
}

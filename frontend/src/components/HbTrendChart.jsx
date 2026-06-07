// Compact hemoglobin sparkline for the Resident record — a plain inline SVG (no
// chart library, so the bundle stays light). Shows the last few screenings as a
// green trend line over a dashed clinical-cutoff reference line, with faint
// below-cutoff (rose) / above-cutoff (green) zones so it's clear where the
// resident sits. Frontend mock data only. points: [{ date, hb }], cutoff: number.
const W = 300
const H = 84
const PAD = { t: 12, r: 12, b: 6, l: 12 }

const trendKey = (pts) => {
  if (pts.length < 2) return 'stable'
  const d = pts[pts.length - 1].hb - pts[0].hb
  if (d >= 0.3) return 'up'
  if (d <= -0.3) return 'down'
  return 'stable'
}
const TREND = {
  up: { label: 'Trending up', chip: 'bg-heal-green/15 text-heal-greenDark', dot: 'bg-heal-green' },
  down: { label: 'Trending down', chip: 'bg-heal-rose/15 text-heal-rose', dot: 'bg-heal-rose' },
  stable: { label: 'Stable', chip: 'bg-heal-line/60 text-heal-muted', dot: 'bg-heal-muted/60' },
}
const fmtShort = (iso) => {
  try {
    return new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
  } catch (e) {
    return iso
  }
}

export default function HbTrendChart({ points = [], cutoff }) {
  if (!points.length) return null
  const hbs = points.map((p) => p.hb)
  const lo = Math.min(...hbs, cutoff != null ? cutoff : Infinity)
  const hi = Math.max(...hbs, cutoff != null ? cutoff : -Infinity)
  const pad = Math.max(0.6, (hi - lo) * 0.3)
  const yMin = lo - pad
  const yMax = hi + pad
  const span = yMax - yMin || 1
  const innerW = W - PAD.l - PAD.r
  const innerH = H - PAD.t - PAD.b
  const x = (i) => PAD.l + (points.length === 1 ? innerW / 2 : (i / (points.length - 1)) * innerW)
  const y = (v) => PAD.t + (1 - (v - yMin) / span) * innerH
  const linePath = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.hb).toFixed(1)}`).join(' ')
  const cy = cutoff != null ? y(cutoff) : null
  const last = points[points.length - 1]
  const t = TREND[trendKey(points)]

  return (
    <div className="animate-rise w-full overflow-hidden rounded-3xl border border-heal-line bg-card p-4 shadow-soft">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-baseline gap-1.5">
          <span className="text-[22px] font-extrabold leading-none tabular-nums text-heal-ink">{last.hb.toFixed(1)}</span>
          <span className="text-[12px] font-semibold text-heal-muted">g/dL latest</span>
        </div>
        <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-bold ${t.chip}`}>
          <span className={`h-1.5 w-1.5 rounded-full ${t.dot}`} />
          {t.label}
        </span>
      </div>

      <svg viewBox={`0 0 ${W} ${H}`} className="mt-2 h-auto w-full" role="img" aria-label="Hemoglobin over recent screenings">
        {cy != null && (
          <>
            {/* below-cutoff (low) and above-cutoff (normal) zones */}
            <rect x={PAD.l} y={cy} width={innerW} height={Math.max(0, H - PAD.b - cy)} fill="rgba(217,98,107,0.07)" />
            <rect x={PAD.l} y={PAD.t} width={innerW} height={Math.max(0, cy - PAD.t)} fill="rgba(45,182,110,0.06)" />
            {/* clinical cutoff reference line */}
            <line x1={PAD.l} y1={cy} x2={W - PAD.r} y2={cy} stroke="#D9626B" strokeWidth="1" strokeDasharray="4 3" opacity="0.7" />
          </>
        )}

        {/* trend line */}
        <path d={linePath} fill="none" stroke="#2DB66E" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />

        {/* points (last one emphasized) */}
        {points.map((p, i) => {
          const isLast = i === points.length - 1
          return (
            <circle
              key={i}
              cx={x(i)}
              cy={y(p.hb)}
              r={isLast ? 4 : 3}
              fill={isLast ? '#1E9E5B' : '#FBFAF7'}
              stroke="#1E9E5B"
              strokeWidth="2"
            />
          )
        })}
      </svg>

      <div className="mt-1 flex justify-between px-0.5 text-[9px] font-medium text-heal-muted">
        {points.map((p, i) => (
          <span key={i}>{fmtShort(p.date)}</span>
        ))}
      </div>

      {cutoff != null && (
        <p className="mt-1.5 text-[10.5px] leading-snug text-heal-muted">
          Dashed line = referral cutoff {cutoff.toFixed(1)} g/dL.
        </p>
      )}
    </div>
  )
}

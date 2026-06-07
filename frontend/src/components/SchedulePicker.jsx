import { useMemo, useState } from 'react'

// Date + time picker for the lab appointment (fixed location). Input-dock component.
//  • Dates: a horizontal rail of day chips starting TOMORROW (today/past are never
//    rendered, so they can't be picked). Tomorrow is pre-selected as the default.
//  • Time: tap-to-pick slot pills (unchanged behaviour).
const SLOTS = ['08:30', '09:30', '10:30', '11:30', '14:00', '15:00', '16:00']
const DAY_COUNT = 14 // ~two weeks of choices, starting tomorrow

const startOfDay = (d) => {
  const x = new Date(d)
  x.setHours(0, 0, 0, 0)
  return x
}
const addDays = (d, n) => {
  const x = new Date(d)
  x.setDate(x.getDate() + n)
  return x
}
// Local-time YYYY-MM-DD (avoids the UTC off-by-one of toISOString()).
const toYMD = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const weekday = (d) => d.toLocaleDateString('en-GB', { weekday: 'short' })
const month = (d) => d.toLocaleDateString('en-GB', { month: 'short' })

export default function SchedulePicker({
  name = 'Hong Kong Sanatorium & Hospital',
  address = '2 Village Road, Happy Valley, Hong Kong',
  onConfirm,
}) {
  // Build the selectable days once: tomorrow → tomorrow + DAY_COUNT-1.
  const days = useMemo(() => {
    const tomorrow = addDays(startOfDay(new Date()), 1)
    return Array.from({ length: DAY_COUNT }, (_, i) => addDays(tomorrow, i))
  }, [])

  const [date, setDate] = useState(() => toYMD(days[0])) // default = tomorrow
  const [time, setTime] = useState('')
  const valid = !!date && !!time

  return (
    <div className="animate-rise rounded-3xl border border-heal-line bg-card p-4 shadow-soft">
      {/* Location */}
      <div className="flex items-center gap-2.5">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-heal-mint text-heal-greenDark">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M12 21s7-5.6 7-11a7 7 0 10-14 0c0 5.4 7 11 7 11z" strokeLinejoin="round" />
            <circle cx="12" cy="10" r="2.5" />
          </svg>
        </span>
        <div className="min-w-0 leading-tight">
          <p className="truncate text-[13px] font-bold text-heal-ink">{name}</p>
          <p className="truncate text-[11.5px] text-heal-muted">{address}</p>
        </div>
      </div>

      {/* Date */}
      <div className="mt-4 flex items-baseline justify-between">
        <label className="text-[10.5px] font-bold uppercase tracking-wide text-heal-muted">Date</label>
        <span className="text-[10.5px] font-medium text-heal-muted/80">Earliest is tomorrow</span>
      </div>
      <div className="-mx-1 mt-2 flex snap-x gap-2 overflow-x-auto px-1 pb-1.5">
        {days.map((d) => {
          const ymd = toYMD(d)
          const selected = ymd === date
          return (
            <button
              key={ymd}
              type="button"
              onClick={() => setDate(ymd)}
              aria-pressed={selected}
              className={`flex w-[58px] shrink-0 snap-start flex-col items-center gap-0.5 rounded-2xl border py-2.5 transition active:scale-[0.97] ${
                selected
                  ? 'border-heal-green bg-heal-green text-white shadow-soft'
                  : 'border-heal-line bg-white text-heal-ink hover:bg-heal-mint'
              }`}
            >
              <span
                className={`text-[10px] font-bold uppercase tracking-wide ${selected ? 'text-white/90' : 'text-heal-muted'}`}
              >
                {weekday(d)}
              </span>
              <span className="text-[18px] font-extrabold leading-none tabular-nums">{d.getDate()}</span>
              <span className={`text-[9.5px] font-semibold ${selected ? 'text-white/80' : 'text-heal-muted'}`}>
                {month(d)}
              </span>
            </button>
          )
        })}
      </div>

      {/* Time */}
      <p className="mt-4 text-[10.5px] font-bold uppercase tracking-wide text-heal-muted">Time</p>
      <div className="mt-1.5 flex flex-wrap gap-2">
        {SLOTS.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setTime(s)}
            aria-pressed={time === s}
            className={`rounded-full px-3.5 py-2 text-[13px] font-semibold transition active:scale-[0.97] ${
              time === s
                ? 'bg-heal-green text-white shadow-soft'
                : 'border border-heal-line bg-white text-heal-muted hover:bg-heal-mint'
            }`}
          >
            {s}
          </button>
        ))}
      </div>

      <button
        type="button"
        disabled={!valid}
        onClick={() => onConfirm(date, time)}
        className="mt-4 w-full rounded-full bg-heal-green px-5 py-3 text-sm font-semibold text-white shadow-soft
                   transition hover:bg-heal-greenDark active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50"
      >
        {valid ? 'Confirm appointment' : 'Pick a time to confirm'}
      </button>
    </div>
  )
}

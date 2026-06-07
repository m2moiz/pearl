import { useState } from 'react'

// Manual entry of the real AllTest finger-prick hemoglobin reading. Styled like a
// little meter readout — a device-screen panel with −/+ steppers and a clear CTA.
// Prefilled with a sensible value but fully editable; the value is real and is the
// only thing handed back via onSubmit (calibration logic lives upstream).
const MIN = 3
const MAX = 25
const round1 = (n) => Math.round(n * 10) / 10

export default function DeviceEntry({ defaultValue = 11.3, onSubmit }) {
  const [value, setValue] = useState(String(defaultValue))
  const num = Number(value)
  const valid = Number.isFinite(num) && num >= MIN && num <= MAX

  const nudge = (d) => {
    const base = Number.isFinite(num) ? num : Number(defaultValue) || 11
    setValue(String(Math.min(MAX, Math.max(MIN, round1(base + d)))))
  }
  const submit = () => valid && onSubmit(num)

  return (
    <div className="animate-rise w-full overflow-hidden rounded-3xl border border-heal-line bg-card shadow-lift">
      {/* Header band */}
      <div className="flex items-center gap-2.5 border-b border-heal-line bg-heal-mint/40 px-5 py-3">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-heal-green text-white">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <rect x="4" y="3" width="16" height="18" rx="3" />
            <path d="M8 8h8M8 12h8M8 16h5" strokeLinecap="round" />
          </svg>
        </span>
        <div className="leading-tight">
          <p className="text-[13px] font-extrabold text-heal-ink">AllTest finger-prick reading</p>
          <p className="text-[11.5px] text-heal-muted">Enter the hemoglobin value shown on the meter</p>
        </div>
      </div>

      {/* Meter readout with steppers */}
      <div className="px-5 pt-5">
        <div className="flex items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => nudge(-0.1)}
            aria-label="Decrease"
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-heal-line bg-white text-heal-greenDark shadow-soft transition hover:bg-heal-mint active:scale-95"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6">
              <path d="M5 12h14" strokeLinecap="round" />
            </svg>
          </button>

          <div className="flex min-w-[156px] items-baseline justify-center gap-1.5 rounded-2xl border border-heal-line bg-paper/70 px-4 py-3 ring-1 ring-inset ring-heal-green/10">
            <input
              type="number"
              inputMode="decimal"
              step="0.1"
              min={MIN}
              max={MAX}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && submit()}
              aria-label="Hemoglobin reading"
              className="w-[92px] bg-transparent text-center text-[34px] font-extrabold leading-none tabular-nums text-heal-ink outline-none
                         [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
            />
            <span className="text-sm font-bold text-heal-muted">g/dL</span>
          </div>

          <button
            type="button"
            onClick={() => nudge(0.1)}
            aria-label="Increase"
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-heal-line bg-white text-heal-greenDark shadow-soft transition hover:bg-heal-mint active:scale-95"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6">
              <path d="M12 5v14M5 12h14" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        <p className={`mt-2 text-center text-[11.5px] font-semibold ${valid ? 'text-heal-muted/0' : 'text-heal-rose'}`}>
          {valid ? ' ' : `Enter a value between ${MIN} and ${MAX} g/dL.`}
        </p>
      </div>

      {/* CTA */}
      <div className="px-5 pb-5">
        <button
          type="button"
          disabled={!valid}
          onClick={submit}
          className="w-full rounded-full bg-heal-green px-5 py-3 text-sm font-semibold text-white shadow-soft
                     transition-all duration-150 hover:-translate-y-0.5 hover:bg-heal-greenDark hover:shadow-lift active:translate-y-0 active:scale-[0.99] disabled:pointer-events-none disabled:opacity-50"
        >
          Use this reading
        </button>
      </div>
    </div>
  )
}

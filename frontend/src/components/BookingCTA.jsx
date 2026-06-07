// Shown when the screening referred the resident. The single place for the
// referral message, the blood-panel details, and the booking action (no duplicate
// chat line). Plain card — no green frame/background.
export default function BookingCTA({ name, onChoose }) {
  const who = name || 'this resident'
  return (
    <div className="animate-rise w-full rounded-3xl border border-heal-line bg-card p-5 shadow-soft">
      <p className="text-sm font-bold text-heal-ink">Hemoglobin is low</p>
      <p className="mt-1 text-[13px] leading-relaxed text-heal-muted">
        We need to confirm it with a lab blood test — a{' '}
        <b className="text-heal-ink">CBC + ferritin + thalassemia panel</b> will confirm the result and pin down the
        cause.
      </p>
      <button
        type="button"
        onClick={() => onChoose()}
        className="mt-4 w-full rounded-2xl bg-heal-green px-4 py-3 text-sm font-semibold text-white shadow-soft
                   transition-all duration-150 hover:-translate-y-0.5 hover:bg-heal-greenDark hover:shadow-lift active:translate-y-0 active:scale-[0.98]"
      >
        Book a blood test for {who}
      </button>
    </div>
  )
}

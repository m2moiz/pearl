// The confirmed-appointment card pushed into the chat.
export default function BookingDetailsCard({ location, date, time }) {
  let dateStr = date
  try {
    dateStr = new Date(`${date}T00:00:00`).toLocaleDateString('en-GB', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    })
  } catch (e) {
    /* keep raw */
  }
  // Split on the FIRST comma only — the address itself contains commas
  // (e.g. "…, Happy Valley, Hong Kong"), so name = before, street = the rest.
  const ci = String(location).indexOf(',')
  const name = ci === -1 ? String(location) : String(location).slice(0, ci).trim()
  const street = ci === -1 ? '' : String(location).slice(ci + 1).trim()

  return (
    <div className="animate-rise w-full overflow-hidden rounded-3xl border border-heal-line bg-card shadow-lift">
      <div className="flex items-center gap-2 border-b border-heal-line bg-heal-mint/40 px-5 py-3">
        <span className="grid h-7 w-7 place-items-center rounded-full bg-heal-green text-white">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4">
            <path d="M5 12l4 4 10-11" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
        <p className="text-[13px] font-extrabold text-heal-ink">Confirmatory test booked</p>
      </div>

      <div className="space-y-3 p-5">
        <Row label="Lab">
          <span className="font-bold text-heal-ink">{name?.trim()}</span>
          {street && <span className="block text-[12px] text-heal-muted">{street.trim()}</span>}
        </Row>
        <Row label="Date">
          <span className="font-bold text-heal-ink">{dateStr}</span>
        </Row>
        <Row label="Time">
          <span className="font-bold text-heal-ink">{time}</span>
        </Row>
      </div>
    </div>
  )
}

function Row({ label, children }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <span className="text-[11px] font-bold uppercase tracking-wide text-heal-muted">{label}</span>
      <span className="text-right text-[13.5px]">{children}</span>
    </div>
  )
}

import ResidentAvatar from './ResidentAvatar.jsx'

// Care-center roster shown at app start, headed by the home's name. Each card
// shows an illustrated avatar, name,
// age · sex · Room, the current status chip, a "time since last screening" note,
// and a gentle "due for screening" flag when overdue (>14 days, or never). Two
// actions: "Results" (past-results record) and "Check again" (fresh screening).
// "Add new resident" falls back to manual onboarding. Demo fixtures, frontend-only
// — the selected resident's age/sex/ethnicity flow into /predict exactly as a
// manually-entered profile does. Status is session-only; App holds the live roster.

// status: 'normal' | 'borderline' | 'low' | null (not screened yet)
export const RESIDENTS = [
  { id: 'chen', name: 'Mrs. Chen', age: 78, sex: 'female', ethnicity: 'Southern Chinese', room: '2A', status: 'low', lastScreened: '2026-06-04' },
  { id: 'wong', name: 'Mr. Wong', age: 82, sex: 'male', ethnicity: 'Southern Chinese', room: '2C', status: 'normal', lastScreened: '2026-05-30' },
  { id: 'lam', name: 'Mrs. Lam', age: 75, sex: 'female', ethnicity: 'Southern Chinese', room: '3B', status: 'borderline', lastScreened: '2026-06-02' },
  { id: 'tanaka', name: 'Mr. Tanaka', age: 80, sex: 'male', ethnicity: 'Japanese', room: '3D', status: null, lastScreened: null },
]

// Map a camera verdict (low | borderline | clear) → roster status. App calls this
// to update a resident after they're screened this session.
export const statusFromVerdict = (verdict) =>
  verdict === 'clear' ? 'normal' : verdict === 'borderline' ? 'borderline' : verdict === 'low' ? 'low' : null

const STATUS = {
  normal: { label: 'Normal', dot: 'bg-heal-green', chip: 'bg-heal-green/15 text-heal-greenDark' },
  borderline: { label: 'Borderline — referred', dot: 'bg-heal-amber', chip: 'bg-heal-amber/15 text-heal-amber' },
  low: { label: 'Low — referred', dot: 'bg-heal-rose', chip: 'bg-heal-rose/15 text-heal-rose' },
}

const OVERDUE_DAYS = 14 // mock threshold: screened longer ago than this (or never) = due
const DAY_MS = 86400000

const sexShort = (s) => (s === 'female' ? 'F' : s === 'male' ? 'M' : '—')
const daysSince = (iso) => {
  if (!iso) return null
  const then = new Date(`${iso}T00:00:00`)
  if (Number.isNaN(then.getTime())) return null
  return Math.max(0, Math.floor((Date.now() - then.getTime()) / DAY_MS))
}
const screenedLabel = (iso) => {
  const d = daysSince(iso)
  if (d == null) return null
  if (d === 0) return 'Screened today'
  if (d === 1) return 'Screened yesterday'
  return `Screened ${d} days ago`
}
const isOverdue = (iso) => {
  const d = daysSince(iso)
  return d == null || d > OVERDUE_DAYS
}

// Shared status chip — also reused by the Resident record header.
export function StatusChip({ status }) {
  const s = STATUS[status]
  if (!s) {
    return (
      <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-heal-line/60 px-2 py-0.5 text-[10px] font-bold text-heal-muted">
        <span className="h-1.5 w-1.5 rounded-full bg-heal-muted/60" />
        Not screened yet
      </span>
    )
  }
  return (
    <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-bold ${s.chip}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${s.dot}`} />
      {s.label}
    </span>
  )
}

export default function ResidentPicker({ residents = RESIDENTS, onSelect, onOpenRecord, onAddNew }) {
  return (
    <div className="animate-rise px-2 pt-3">
      <h2 className="px-1 text-[17px] font-extrabold tracking-tight text-heal-ink">Pine Care Elderly Home</h2>

      <ul className="mt-3 space-y-2">
        {residents.map((r) => {
          const screened = screenedLabel(r.lastScreened)
          const overdue = isOverdue(r.lastScreened)
          return (
            <li key={r.id} className="rounded-3xl border border-heal-line bg-card px-4 py-3 shadow-soft">
              <div className="flex items-start gap-3">
                <ResidentAvatar seed={r.id} size={44} />
                <div className="min-w-0 flex-1 leading-tight">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[15px] font-bold text-heal-ink">{r.name}</span>
                    <StatusChip status={r.status} />
                  </div>
                  <p className="mt-0.5 truncate text-[12px] font-medium text-heal-muted">
                    {r.age} · {sexShort(r.sex)} · Room {r.room}
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    {screened && <span className="text-[11.5px] font-medium text-heal-muted">{screened}</span>}
                    {overdue && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-heal-amber/15 px-1.5 py-0.5 text-[9.5px] font-bold text-heal-amber">
                        <span className="h-1.5 w-1.5 rounded-full bg-heal-amber" />
                        Due for screening
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="mt-3 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => onOpenRecord(r)}
                  className="inline-flex items-center justify-center gap-1.5 rounded-full border border-heal-line bg-white px-3 py-2 text-[13px] font-semibold text-heal-muted
                             transition hover:bg-heal-mint active:scale-[0.98]"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M7 3h8l4 4v14H7z" strokeLinejoin="round" />
                    <path d="M14 3v5h5M9.5 13h6M9.5 16.5h6" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  Results
                </button>
                <button
                  type="button"
                  onClick={() => onSelect(r)}
                  className="inline-flex items-center justify-center gap-1.5 rounded-full bg-heal-green px-3 py-2 text-[13px] font-semibold text-white shadow-soft
                             transition hover:bg-heal-greenDark active:scale-[0.98]"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                    <path d="M3 12a9 9 0 1 0 2.6-6.3" strokeLinecap="round" strokeLinejoin="round" />
                    <path d="M3 4v4h4" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  Check again
                </button>
              </div>
            </li>
          )
        })}
      </ul>

      <button
        type="button"
        onClick={onAddNew}
        className="mt-3 flex w-full items-center justify-center gap-2 rounded-3xl border border-dashed border-heal-green/50 bg-heal-mint/40 px-4 py-3.5
                   text-[14px] font-semibold text-heal-greenDark transition hover:bg-heal-mint active:scale-[0.99]"
      >
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4">
          <path d="M12 5v14M5 12h14" strokeLinecap="round" />
        </svg>
        Add new resident
      </button>
    </div>
  )
}

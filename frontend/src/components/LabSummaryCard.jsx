import BiomarkerScale from './BiomarkerScale.jsx'
import { isHemoglobin, isFlagged, statusMeta, repairHemoglobinValue } from '../lib/biomarkers.js'

// Short, scannable chat card: the punchy `summary`, then hemoglobin pinned at the
// TOP as the headline value with its real extracted number — ALWAYS, in OR out of
// range, because it's the whole subject of this screening. Below it, a range-scale
// for each OTHER flagged (out-of-range / borderline) marker. Hb is excluded from
// that list so it's never shown twice; normal non-Hb markers aren't shown here.
export default function LabSummaryCard({ summary, detailed_summary, biomarkers = [], onSeeFullReport }) {
  const rows = Array.isArray(biomarkers) ? biomarkers : []
  const hbRaw = rows.find((b) => isHemoglobin(b.name)) || null // headline value, always shown
  const hb = hbRaw ? repairHemoglobinValue(hbRaw) : null // guard against the OCR digit-drop
  const hbMeta = hb ? statusMeta(hb.status) : null
  const flagged = rows.filter((b) => isFlagged(b.status) && !isHemoglobin(b.name))

  const hasMore = (detailed_summary && detailed_summary.trim()) || rows.length > 0

  return (
    <div className="animate-rise w-full overflow-hidden rounded-3xl border border-heal-line bg-card shadow-lift">
      <div className="p-5">
        <p className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-heal-muted">Lab report · summary</p>

        {summary && <p className="mt-3 text-[13.5px] leading-relaxed text-heal-ink whitespace-pre-line">{summary}</p>}

        {/* Hemoglobin — pinned at the top with its real value, in OR out of range. */}
        {hb && (
          <div className="mt-4 flex items-end justify-between gap-3 border-t border-heal-line pt-4">
            <div className="leading-tight">
              <p className="text-[10px] font-bold uppercase tracking-[0.08em] text-heal-muted">Hemoglobin</p>
              {hb.status && (
                <p className="mt-0.5 text-[11.5px] font-bold capitalize" style={{ color: hbMeta.color }}>
                  {hb.status}
                </p>
              )}
            </div>
            <div className="shrink-0 text-right leading-none">
              <span className="text-[24px] font-extrabold tabular-nums" style={{ color: hbMeta.color }}>
                {hb.value}
              </span>
              {hb.unit && <span className="ml-1 text-[12px] font-semibold text-heal-muted">{hb.unit}</span>}
            </div>
          </div>
        )}

        {flagged.length > 0 && (
          <div className="mt-4 space-y-3 border-t border-heal-line pt-4">
            {flagged.map((b, i) => (
              <BiomarkerScale key={i} {...b} />
            ))}
          </div>
        )}

        {hasMore && (
          <button
            type="button"
            onClick={onSeeFullReport}
            className="mt-4 inline-flex items-center gap-1.5 rounded-full border border-heal-green/40 bg-white px-4 py-2 text-[13px] font-semibold text-heal-greenDark
                       shadow-soft transition hover:bg-heal-mint active:scale-[0.98]"
          >
            See full report
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
              <path d="M5 12h14m0 0l-6-6m6 6l-6 6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        )}
      </div>
    </div>
  )
}

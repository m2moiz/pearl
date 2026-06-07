import { useState } from 'react'
import ResultCard from './ResultCard.jsx'
import CalibrationCard from './CalibrationCard.jsx'
import LabSummaryCard from './LabSummaryCard.jsx'
import ActionPlanCard from './ActionPlanCard.jsx'
import FullReportModal from './FullReportModal.jsx'
import HbTrendChart from './HbTrendChart.jsx'
import ResidentAvatar from './ResidentAvatar.jsx'
import { StatusChip } from './ResidentPicker.jsx'

// Full-screen "Resident record" — that resident's PAST results, rendered with the
// SAME card components as the live flow (ResultCard / CalibrationCard /
// LabSummaryCard / ActionPlanCard / FullReportModal). Data is hardcoded demo mock,
// frontend-only — no backend call. Each record is internally consistent: the
// camera Hb, verdict, device/calibrated value, lab, and care plan all agree.
const sexShort = (s) => (s === 'female' ? 'F' : s === 'male' ? 'M' : '—')
const fmtDate = (iso) => {
  try {
    return new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
  } catch (e) {
    return iso
  }
}

// id → record. A resident with no entry (e.g. Mr. Tanaka) shows the empty state.
const RECORDS = {
  // Low / referred — iron-deficiency picture.
  chen: {
    lastScreening: { date: '2026-06-04', hb: 10.4, band: 1.2, verdict: 'low', confidence: 0.61, threshold: 12.0, refer_margin: 1.0 },
    trend: { cutoff: 12.0, points: [{ date: '2026-03-10', hb: 9.8 }, { date: '2026-04-28', hb: 10.3 }, { date: '2026-06-04', hb: 10.8 }] },
    device: {
      note: "Calibrated to Mrs. Chen's AllTest reading (10.9 g/dL).",
      calibratedHb: 10.8,
      method: { device_weight: 0.7, camera_weight: 0.3, device_Hb: 10.9, camera_Hb: 10.4 },
    },
    lab: {
      summary:
        'Hemoglobin is low at 10.5 g/dL with low ferritin (8 µg/L) and a low MCV — a classic iron-deficiency anaemia picture.',
      detailed_summary:
        "Mrs. Chen's hemoglobin is 10.5 g/dL (reference 12.0–16.0), confirming anaemia. Ferritin is low at 8 µg/L and transferrin saturation is 9%, indicating depleted iron stores, and the microcytic MCV (74 fL) fits iron-deficiency anaemia. White cell count is normal. Recommended: oral iron with vitamin C, dietary iron, and a recheck of hemoglobin and ferritin in 8–12 weeks.",
      biomarkers: [
        { name: 'Hemoglobin', value: '10.5', unit: 'g/dL', reference_low: 12.0, reference_high: 16.0, reference_range: '12.0-16.0', status: 'low' },
        { name: 'Ferritin', value: '8', unit: 'µg/L', reference_low: 15, reference_high: 150, reference_range: '15-150', status: 'low' },
        { name: 'MCV', value: '74', unit: 'fL', reference_low: 80, reference_high: 100, reference_range: '80-100', status: 'low' },
        { name: 'Transferrin saturation', value: '9', unit: '%', reference_low: 20, reference_high: 50, reference_range: '20-50', status: 'low' },
        { name: 'White cell count', value: '6.2', unit: '10⁹/L', reference_low: 4.0, reference_high: 11.0, reference_range: '4.0-11.0', status: 'normal' },
      ],
    },
    plan: {
      nutrition: [
        'Iron-rich meals: lean red meat, liver, clams, tofu, lentils',
        'Pair iron foods with vitamin C (orange, bell pepper) to boost absorption',
        'Avoid tea or coffee within an hour of iron-rich meals',
      ],
      exercise: [
        'Gentle daily walks (15–20 min) as energy allows',
        'Light resistance work twice a week to keep strength up',
      ],
      sleep: ['Aim for 7–8 hours — iron deficiency worsens fatigue', 'Keep a consistent wind-down routine'],
      supplements: ['Ferrous sulfate as prescribed, taken with vitamin C', 'Recheck hemoglobin and ferritin in 8–12 weeks'],
    },
  },

  // Normal — no referral, so no device/lab/plan.
  wong: {
    lastScreening: { date: '2026-05-30', hb: 14.6, band: 1.0, verdict: 'clear', confidence: 0.81, threshold: 13.0, refer_margin: 1.0 },
    trend: { cutoff: 13.0, points: [{ date: '2026-03-25', hb: 14.4 }, { date: '2026-04-30', hb: 14.7 }, { date: '2026-05-30', hb: 14.6 }] },
    note: 'Within the normal range — no referral needed. Continue routine screening.',
  },

  // Borderline / referred — adequate iron stores, monitor.
  lam: {
    lastScreening: { date: '2026-06-02', hb: 12.4, band: 1.1, verdict: 'borderline', confidence: 0.56, threshold: 12.0, refer_margin: 1.0 },
    trend: { cutoff: 12.0, points: [{ date: '2026-04-02', hb: 12.2 }, { date: '2026-05-05', hb: 12.0 }, { date: '2026-06-02', hb: 12.1 }] },
    device: {
      note: "Calibrated to Mrs. Lam's AllTest reading (12.0 g/dL).",
      calibratedHb: 12.1,
      method: { device_weight: 0.7, camera_weight: 0.3, device_Hb: 12.0, camera_Hb: 12.4 },
    },
    lab: {
      summary: 'Hemoglobin is borderline at 12.1 g/dL with normal iron stores — worth monitoring.',
      detailed_summary:
        "Mrs. Lam's hemoglobin is 12.1 g/dL, just at the lower reference limit. Ferritin (24 µg/L) and MCV (84 fL) are within range, so iron stores look adequate. This is a borderline result — maintain an iron-rich diet and recheck hemoglobin in about three months.",
      biomarkers: [
        { name: 'Hemoglobin', value: '12.1', unit: 'g/dL', reference_low: 12.0, reference_high: 16.0, reference_range: '12.0-16.0', status: 'borderline' },
        { name: 'Ferritin', value: '24', unit: 'µg/L', reference_low: 15, reference_high: 150, reference_range: '15-150', status: 'normal' },
        { name: 'MCV', value: '84', unit: 'fL', reference_low: 80, reference_high: 100, reference_range: '80-100', status: 'normal' },
      ],
    },
    plan: {
      nutrition: [
        'Include iron-rich foods (leafy greens, beans, lean meat) at most meals',
        'Add a vitamin C source with meals to aid absorption',
      ],
      exercise: ['Regular light activity — a daily walk is plenty'],
      sleep: ['Keep a steady 7–8 hour sleep schedule'],
      supplements: ['No supplement needed yet — recheck hemoglobin in about 3 months'],
    },
  },
}

function Section({ title, children }) {
  return (
    <section className="mt-4">
      <p className="mb-2 px-1 text-[11px] font-bold uppercase tracking-[0.08em] text-heal-muted">{title}</p>
      {children}
    </section>
  )
}

export default function ResidentRecord({ resident, onClose, onCheckAgain }) {
  const [showFull, setShowFull] = useState(false)
  const rec = RECORDS[resident.id] || null

  return (
    <div className="fixed inset-0 z-[70] flex flex-col bg-paper sm:items-center sm:justify-center sm:bg-heal-ink/40 sm:p-4">
      <div className="flex h-full w-full max-w-[460px] flex-col overflow-hidden bg-paper sm:max-h-[92vh] sm:rounded-[2rem] sm:border sm:border-heal-line sm:shadow-lift">
        {/* Top chrome: back to dashboard */}
        <div className="flex items-center gap-2 border-b border-heal-line bg-paper/90 px-3 py-3 backdrop-blur">
          <button
            type="button"
            onClick={onClose}
            aria-label="Back to dashboard"
            className="grid h-9 w-9 place-items-center rounded-full border border-heal-line bg-white text-heal-muted transition hover:bg-heal-mint"
          >
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
              <path d="M15 18l-6-6 6-6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          <p className="text-[15px] font-extrabold tracking-tight text-heal-ink">Resident record</p>
        </div>

        {/* Scrollable body */}
        <div className="heal-scroll flex-1 overflow-y-auto p-4">
          {/* Identity header */}
          <div className="flex items-center gap-3 rounded-3xl border border-heal-line bg-card px-4 py-3 shadow-soft">
            <ResidentAvatar seed={resident.id} size={44} />
            <div className="min-w-0 flex-1 leading-tight">
              <p className="truncate text-[16px] font-extrabold text-heal-ink">{resident.name}</p>
              <p className="mt-0.5 text-[12px] font-medium text-heal-muted">
                {resident.age} · {sexShort(resident.sex)} · Room {resident.room}
              </p>
            </div>
            <StatusChip status={resident.status} />
          </div>

          {rec ? (
            <>
              {rec.lastScreening && (
                <Section title="Last screening">
                  <ResultCard
                    variant="camera"
                    title="Camera screening estimate"
                    subtitle={`Tier 1 · ${fmtDate(rec.lastScreening.date)}`}
                    hb={rec.lastScreening.hb}
                    band={rec.lastScreening.band}
                    verdict={rec.lastScreening.verdict}
                    confidence={rec.lastScreening.confidence}
                    threshold={rec.lastScreening.threshold}
                    refer_margin={rec.lastScreening.refer_margin}
                  />
                </Section>
              )}

              {rec.trend && (
                <Section title="Hemoglobin trend">
                  <HbTrendChart points={rec.trend.points} cutoff={rec.trend.cutoff} />
                </Section>
              )}

              {rec.device && (
                <Section title="Device confirmation">
                  <CalibrationCard calibratedHb={rec.device.calibratedHb} note={rec.device.note} method={rec.device.method} />
                </Section>
              )}

              {rec.lab && (
                <Section title="Lab results">
                  <LabSummaryCard
                    summary={rec.lab.summary}
                    detailed_summary={rec.lab.detailed_summary}
                    biomarkers={rec.lab.biomarkers}
                    onSeeFullReport={() => setShowFull(true)}
                  />
                </Section>
              )}

              {rec.plan && (
                <Section title="Care plan">
                  <ActionPlanCard plan={rec.plan} mensaUsed={rec.mensaUsed} />
                </Section>
              )}

              {rec.note && <p className="mt-4 px-1 text-[12.5px] leading-relaxed text-heal-muted">{rec.note}</p>}
            </>
          ) : (
            <div className="mt-4 rounded-3xl border border-dashed border-heal-line bg-card px-5 py-9 text-center shadow-soft">
              <span className="mx-auto mb-3 grid h-11 w-11 place-items-center rounded-full bg-heal-mint text-heal-greenDark">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M4 7h3l1.5-2h7L18 7h2a1 1 0 011 1v10a1 1 0 01-1 1H4a1 1 0 01-1-1V8a1 1 0 011-1z" strokeLinejoin="round" />
                  <circle cx="12" cy="13" r="3.2" />
                </svg>
              </span>
              <p className="text-[14px] font-bold text-heal-ink">No previous results</p>
              <p className="mx-auto mt-1 max-w-[270px] text-[12.5px] leading-relaxed text-heal-muted">
                {resident.name} hasn’t been screened yet. Run the first screening to start their record.
              </p>
              <button
                type="button"
                onClick={onCheckAgain}
                className="mt-4 inline-flex items-center gap-2 rounded-full bg-heal-green px-5 py-2.5 text-sm font-semibold text-white shadow-soft
                           transition-all duration-150 hover:-translate-y-0.5 hover:bg-heal-greenDark hover:shadow-lift active:translate-y-0 active:scale-[0.98]"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M4 7h3l1.5-2h7L18 7h2a1 1 0 011 1v10a1 1 0 01-1 1H4a1 1 0 01-1-1V8a1 1 0 011-1z" strokeLinejoin="round" />
                  <circle cx="12" cy="13" r="3.2" />
                </svg>
                Run first screening
              </button>
            </div>
          )}
        </div>
      </div>

      {showFull && rec?.lab && (
        <FullReportModal
          summary={rec.lab.summary}
          detailed_summary={rec.lab.detailed_summary}
          biomarkers={rec.lab.biomarkers}
          onClose={() => setShowFull(false)}
        />
      )}
    </div>
  )
}

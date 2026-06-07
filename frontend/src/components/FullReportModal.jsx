import { useRef, useState } from 'react'
import { statusMeta, isHemoglobin, isFlagged, repairHemoglobinValue } from '../lib/biomarkers.js'

// Full-screen lab report view (modal). The report body uses explicit inline colours
// so the html2canvas → jsPDF export looks identical to what's on screen.
const C = {
  paper: '#F5F3EF',
  card: '#FBFAF7',
  ink: '#16241D',
  muted: '#6B7568',
  line: '#E7E3DB',
  green: '#2DB66E',
  greenDark: '#1E9E5B',
  mint: '#E7F5EE',
}

export default function FullReportModal({ summary, detailed_summary, biomarkers = [], onClose }) {
  const reportRef = useRef(null)
  const [downloading, setDownloading] = useState(false)
  const narrative = (detailed_summary && detailed_summary.trim()) || summary

  const rows = (Array.isArray(biomarkers) ? biomarkers : []).map(repairHemoglobinValue)
  const byHb = (a, b) => (isHemoglobin(b.name) ? 1 : 0) - (isHemoglobin(a.name) ? 1 : 0)
  const flagged = rows.filter((b) => isFlagged(b.status)).sort(byHb)
  const inRange = rows.filter((b) => !isFlagged(b.status)).sort(byHb)
  const today = (() => {
    try {
      return new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
    } catch (e) {
      return ''
    }
  })()

  async function downloadPdf() {
    if (!reportRef.current) return
    setDownloading(true)
    try {
      const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')])
      const canvas = await html2canvas(reportRef.current, {
        scale: 2,
        backgroundColor: C.card,
        useCORS: true,
        windowWidth: reportRef.current.scrollWidth,
      })
      const img = canvas.toDataURL('image/png')
      const pdf = new jsPDF({ unit: 'pt', format: 'a4' })
      const pageW = pdf.internal.pageSize.getWidth()
      const pageH = pdf.internal.pageSize.getHeight()
      const imgW = pageW
      const imgH = (canvas.height * imgW) / canvas.width
      let heightLeft = imgH
      let position = 0
      pdf.addImage(img, 'PNG', 0, position, imgW, imgH)
      heightLeft -= pageH
      while (heightLeft > 0) {
        position -= pageH
        pdf.addPage()
        pdf.addImage(img, 'PNG', 0, position, imgW, imgH)
        heightLeft -= pageH
      }
      pdf.save('pearl-lab-report.pdf')
    } catch (e) {
      // eslint-disable-next-line no-console
      console.error('PDF export failed', e)
    } finally {
      setDownloading(false)
    }
  }

  return (
    <div className="fixed inset-0 z-[70] flex flex-col bg-paper sm:items-center sm:justify-center sm:bg-heal-ink/40 sm:p-4">
      <div className="flex h-full w-full max-w-[460px] flex-col overflow-hidden bg-paper sm:max-h-[92vh] sm:rounded-[2rem] sm:border sm:border-heal-line sm:shadow-lift">
        {/* Modal chrome (not part of the PDF) */}
        <div className="flex items-center justify-between gap-2 border-b border-heal-line bg-paper/90 px-4 py-3 backdrop-blur">
          <p className="text-[15px] font-extrabold tracking-tight text-heal-ink">
            <span className="text-heal-green">Pearl</span> lab report
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={downloadPdf}
              disabled={downloading}
              className="inline-flex items-center gap-1.5 rounded-full bg-heal-green px-4 py-2 text-[13px] font-semibold text-white shadow-soft
                         transition hover:bg-heal-greenDark active:scale-[0.98] disabled:opacity-60"
            >
              {downloading ? (
                <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white border-t-transparent" />
              ) : (
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M12 3v12m0 0l-4-4m4 4l4-4M5 21h14" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              )}
              {downloading ? 'Preparing…' : 'Download'}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close report"
              className="grid h-9 w-9 place-items-center rounded-full border border-heal-line bg-white text-heal-muted transition hover:bg-heal-mint"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
              </svg>
            </button>
          </div>
        </div>

        {/* Scrollable report (the element captured to PDF) */}
        <div className="heal-scroll flex-1 overflow-y-auto p-4">
          <div ref={reportRef} style={{ background: C.card, borderRadius: 18, border: `1px solid ${C.line}`, padding: 20 }}>
            {/* Branding header */}
            <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', borderBottom: `1px solid ${C.line}`, paddingBottom: 12 }}>
              <div>
                <p style={{ fontSize: 19, fontWeight: 800, letterSpacing: '-0.01em', color: C.ink, margin: 0 }}>
                  <span style={{ color: C.green }}>Pearl</span>
                </p>
                <p style={{ fontSize: 11, color: C.muted, margin: '2px 0 0' }}>Elder-care anemia screening · Lab report summary{today ? ` · ${today}` : ''}</p>
              </div>
              <span style={{ fontSize: 10, fontWeight: 700, color: C.greenDark, background: C.mint, borderRadius: 999, padding: '4px 9px' }}>
                screening
              </span>
            </div>

            {/* Detailed narrative (the richer detailed_summary) */}
            {narrative && (
              <div style={{ marginTop: 16 }}>
                <p style={{ fontSize: 10.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: C.muted, margin: 0 }}>
                  Summary
                </p>
                <p style={{ fontSize: 13.5, lineHeight: 1.55, color: C.ink, margin: '6px 0 0', whiteSpace: 'pre-line' }}>{narrative}</p>
              </div>
            )}

            {flagged.length > 0 && <Section title="Needs attention" rows={flagged} />}
            {inRange.length > 0 && <Section title="In range" rows={inRange} />}

            {rows.length === 0 && (
              <p style={{ marginTop: 16, fontSize: 12.5, color: C.muted }}>No individual biomarkers were extracted from this report.</p>
            )}

            {/* Footer */}
            <p style={{ marginTop: 20, paddingTop: 12, borderTop: `1px solid ${C.line}`, fontSize: 10, lineHeight: 1.5, color: C.muted }}>
              Generated by Pearl.
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}

function Section({ title, rows }) {
  return (
    <div style={{ marginTop: 16 }}>
      <p style={{ fontSize: 10.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: C.muted, margin: '0 0 8px' }}>
        {title}
      </p>
      <div style={{ borderRadius: 14, border: `1px solid ${C.line}`, overflow: 'hidden' }}>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr auto auto',
            gap: 8,
            background: 'rgba(245,243,239,0.7)',
            padding: '7px 14px',
            fontSize: 9.5,
            fontWeight: 700,
            textTransform: 'uppercase',
            letterSpacing: '0.04em',
            color: C.muted,
          }}
        >
          <span>Biomarker</span>
          <span style={{ textAlign: 'right' }}>Value</span>
          <span style={{ textAlign: 'right' }}>Status</span>
        </div>
        {rows.map((b, i) => {
          const isHb = isHemoglobin(b.name)
          const meta = statusMeta(b.status)
          return (
            <div
              key={i}
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr auto auto',
                gap: 8,
                alignItems: 'center',
                padding: '10px 14px',
                borderTop: `1px solid ${C.line}`,
                background: isHb ? 'rgba(231,245,238,0.55)' : 'transparent',
              }}
            >
              <div style={{ minWidth: 0 }}>
                <p style={{ fontSize: 13, fontWeight: isHb ? 800 : 600, color: C.ink, margin: 0 }}>{b.name}</p>
                {b.reference_range && (
                  <p style={{ fontSize: 10.5, color: C.muted, margin: '1px 0 0' }}>
                    ref {b.reference_range}
                    {b.unit ? ` ${b.unit}` : ''}
                  </p>
                )}
              </div>
              <span style={{ fontSize: 13.5, fontWeight: 700, color: C.ink, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                {b.value}
                {b.unit ? <span style={{ fontSize: 10.5, fontWeight: 500, color: C.muted, marginLeft: 2 }}>{b.unit}</span> : null}
              </span>
              <span
                style={{
                  justifySelf: 'end',
                  fontSize: 10,
                  fontWeight: 700,
                  textTransform: 'capitalize',
                  color: meta.color,
                  background: meta.bg,
                  borderRadius: 999,
                  padding: '3px 8px',
                  whiteSpace: 'nowrap',
                }}
              >
                {b.status || '—'}
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

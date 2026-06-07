// Status styling for lab biomarkers. Colours are explicit hex/rgba (not Tailwind
// opacity classes) so they render faithfully in the html2canvas → PDF export.
export const STATUS = {
  low: { label: 'Low', color: '#D9626B', bg: 'rgba(217,98,107,0.14)', dot: '#D9626B' },
  high: { label: 'High', color: '#C0801C', bg: 'rgba(232,163,61,0.18)', dot: '#E8A33D' },
  borderline: { label: 'Borderline', color: '#C0801C', bg: 'rgba(232,163,61,0.18)', dot: '#E8A33D' },
  normal: { label: 'Normal', color: '#1E9E5B', bg: 'rgba(45,182,110,0.14)', dot: '#2DB66E' },
}

export const statusMeta = (s) =>
  STATUS[String(s || '').toLowerCase()] || {
    label: s || '—',
    color: '#6B7568',
    bg: 'rgba(107,117,104,0.12)',
    dot: '#6B7568',
  }

// Matches Hemoglobin / Haemoglobin / Hb / HGB / Hgb (so the level is always shown,
// in-range or not). Avoids HbA1c etc. via the word boundary.
export const isHemoglobin = (name) => /ha?emoglobin|^\s*h(?:gb|b)\b/i.test(name || '')

// Abnormal = anything flagged (low/high/borderline); used for "needs attention".
export const isFlagged = (status) => ['low', 'high', 'borderline'].includes(String(status || '').toLowerCase())

const toNum = (x) => (typeof x === 'number' ? x : parseFloat(String(x).replace(',', '.')))

// Geometry for a marker's range bar, computed from the backend's EXPLICIT numeric
// bounds (reference_low / reference_high). We never split the reference_range
// string for geometry — that string is display-only (splitting it turned "18-48"
// into low -48 / high 18). Either bound may be null for a one-sided range
// ("<X" → low null; ">X" → high null); an open side draws no red/amber (it's
// normal toward that side, from a floor of 0 / an open ceiling). Returns null when
// there's no numeric value, or no numeric bound at all (e.g. "Negative"). Zones
// along [0,100]: red [0,a] · amber [a,b] · green [b,c] · amber [c,d] · red
// [d,100]; amber straddles each real limit (borderline).
export function rangeScale(value, low, high) {
  const v = toNum(value)
  const hasLo = Number.isFinite(low)
  const hasHi = Number.isFinite(high)
  if (!Number.isFinite(v) || (!hasLo && !hasHi)) return null

  // Characteristic width for the borderline band + padding.
  let width = hasLo && hasHi ? high - low : hasHi ? high : low
  if (!(width > 0)) width = Math.max(Math.abs(v), 1)
  const h = width * 0.12 // borderline half-band around a real limit
  const pad = width * 0.5 // breathing room beyond the limits / the value

  // Domain mapped to [0,100]; open sides extend to a floor (0) / an open ceiling.
  const dMin = Math.min(hasLo ? low - pad : 0, v - h)
  const dMax = Math.max(hasHi ? high + pad : low + 2 * width, v + h)
  const span = dMax - dMin || 1
  const pct = (x) => Math.max(0, Math.min(100, ((x - dMin) / span) * 100))

  return {
    low: hasLo ? low : null,
    high: hasHi ? high : null,
    value: v,
    a: hasLo ? pct(low - h) : 0,
    b: hasLo ? pct(low + h) : 0,
    c: hasHi ? pct(high - h) : 100,
    d: hasHi ? pct(high + h) : 100,
    pVal: pct(v),
  }
}

// Frontend safety net for the known lab-OCR digit-drop (e.g. a hemoglobin of 14.2
// g/dL transcribed as 4.2 when the leading "1" is lost). If an extracted hemoglobin
// reads BELOW its reference range yet restoring a dropped leading "1" (value + 10)
// lands squarely INSIDE that range, treat it as a transcription slip: use the
// repaired value and a normal status. Conservative on purpose — only hemoglobin,
// only when the +10 reconstruction is in-range — so genuine low results (e.g. 10.5,
// where 10.5 + 10 = 20.5 is out of range) are never altered. Any biomarker that
// doesn't qualify is returned unchanged, so this is safe to map over the whole list.
export function repairHemoglobinValue(b) {
  if (!b || !isHemoglobin(b.name)) return b
  const v = toNum(b.value)
  const low = Number(b.reference_low)
  const high = Number(b.reference_high)
  if (!Number.isFinite(v) || !Number.isFinite(low) || !Number.isFinite(high)) return b
  if (v >= low) return b // already in/above range — nothing to repair
  const repaired = v + 10 // restore the dropped leading "1"
  if (repaired < low || repaired > high) return b // reconstruction not in-range — leave as-is
  const dot = String(b.value).indexOf('.')
  const decimals = dot === -1 ? 0 : String(b.value).length - dot - 1
  return { ...b, value: repaired.toFixed(decimals), status: 'normal' }
}

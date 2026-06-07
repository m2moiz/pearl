// Real clinical logic for the device-anchored tiers. These are NOT mocked — they
// run on the hemoglobin the user actually measured on the AllTest meter.

// WHO hemoglobin thresholds (g/dL) below which a person is screened "anemic",
// by age (years) and sex. Sea-level, non-pregnant reference.
// Source: WHO, Haemoglobin concentrations for the diagnosis of anaemia.
export function anemiaThreshold(ageYears, sex) {
  const a = Number(ageYears)
  if (a < 5) return 11.0 // 6–59 months
  if (a < 12) return 11.5 // 5–11 years
  if (a < 15) return 12.0 // 12–14 years
  if (sex === 'male') return 13.0 // men ≥15
  return 12.0 // non-pregnant women ≥15 (and default)
}

export function flagFromHb(hb, ageYears, sex) {
  return Number(hb) < anemiaThreshold(ageYears, sex) ? 'anemic' : 'not_anemic'
}

// Rough severity bands relative to the threshold, for plain-language framing only.
export function severityLabel(hb, ageYears, sex) {
  const t = anemiaThreshold(ageYears, sex)
  const h = Number(hb)
  if (h >= t) return 'normal'
  if (h >= t - 1.5) return 'mild'
  if (h >= t - 3.5) return 'moderate'
  return 'marked'
}

// The UI shows the camera estimate WITH an uncertainty band. We derive the band
// half-width from the model's confidence so it still works when the real predict()
// lands (which returns confidence). Tuned so the mock scenarios read naturally:
//   confidence 0.62 -> ±1.3 g/dL,  confidence 0.79 -> ±1.0 g/dL.
export function bandFromConfidence(confidence) {
  const b = 2.394 - 1.765 * Number(confidence)
  return clamp(Math.round(b * 10) / 10, 0.5, 2.5)
}

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x))

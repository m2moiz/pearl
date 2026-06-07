// ─────────────────────────────────────────────────────────────────────────────
// THE one interface to the model. The API is the single source of truth:
// predict() reads verdict / refer / threshold straight from the response and does
// NOT re-derive any "Hb < threshold" rule locally (that would drift from the API
// and the report).
//
// HYBRID mode:
//  • "live" (default): call the backend's REAL model and render exactly what it sends.
//  • dev toggle "anemic"/"normal": return a canned result (same shape) for stage safety.
//  • offline: if the live backend is unreachable, fall back to the canned default.
//
// Live /predict response (single source of truth):
//   { Hb_estimate, verdict: "low"|"borderline"|"clear", refer: <bool>, flag,
//     confidence, hb_std, anemic_threshold, refer_margin, model }
//
// /calibrate: { true_device_Hb, camera_Hb } -> { mode, offset, scale, n }
//   Store the returned object and send it back as `person_calibration` on the next
//   /predict.
// ─────────────────────────────────────────────────────────────────────────────

import scenarios from '../../shared/mock_scenarios.json'
import { dlog } from '../lib/devlog.js'

// Backend base URL is configurable.
//  • Desktop (page served from localhost): hit the backend directly on localhost.
//  • Phone / any non-localhost host (e.g. opened via the frontend HTTPS tunnel):
//    use the configured HTTPS backend tunnel — never the phone's own localhost,
//    and HTTPS-only to avoid mixed-content blocking.
const LOCAL_API = import.meta.env.VITE_LOCAL_API_URL || 'http://localhost:8000'
// VITE_PREDICT_API is accepted as an alias of VITE_API_BASE_URL.
const TUNNEL_API = import.meta.env.VITE_API_BASE_URL || import.meta.env.VITE_PREDICT_API || null

function apiBase() {
  if (typeof location !== 'undefined') {
    const h = location.hostname
    const isLocal = h === 'localhost' || h === '127.0.0.1' || h === '[::1]'
    if (!isLocal && TUNNEL_API) return TUNNEL_API
  }
  return LOCAL_API
}

// Dev-toggle keys that force a canned scenario (everything else = live model).
const FORCED = new Set(['anemic', 'normal'])

function pickScenario(key) {
  const k = key || scenarios.default
  return scenarios.scenarios[k] || scenarios.scenarios[scenarios.default]
}

// Canned result — forced dev-toggle scenarios and the offline fallback. Same shape
// as the normalized live response.
function localMockPredict(scenarioKey, source = 'js-mock') {
  const s = pickScenario(scenarioKey)
  return {
    Hb_estimate: s.Hb_estimate,
    verdict: s.verdict,
    refer: s.refer,
    confidence: s.confidence,
    band: s.hb_std,
    threshold: s.anemic_threshold,
    refer_margin: s.refer_margin,
    source,
  }
}

/**
 * predict(image, age, sex, ethnicity, opts) ->
 *   { Hb_estimate, verdict, refer, confidence, band, threshold, refer_margin, source }
 * opts: { bbox, person_calibration, __scenario }
 *   __scenario: 'live'/null → real model; 'anemic'|'normal' → forced canned result.
 * verdict/refer come straight from the API; nothing is re-derived here.
 */
export async function predict(image, age, sex, ethnicity, opts = {}) {
  const { bbox = null, person_calibration = null, __scenario = null } = opts

  // Stage-safety override: force a guaranteed canned ending.
  if (__scenario && FORCED.has(__scenario)) {
    const r = localMockPredict(__scenario)
    dlog.toggle(`/predict SKIPPED — dev-toggle forced "${__scenario}" (canned, no backend call)`, r)
    return r
  }

  // Live: the backend's real model — render exactly what it returns.
  const url = `${apiBase()}/predict`
  try {
    const body = { image, age, sex, ethnicity }
    // User-selected conjunctiva region: integer-pixel [x1,y1,x2,y2] in image space.
    // This is the ROI the model reads — NOT card_bbox (which the backend ignores).
    if (bbox) body.bbox = bbox
    if (person_calibration) body.person_calibration = person_calibration

    const isDataUri = typeof image === 'string' && image.startsWith('data:')
    const imageFormat = isDataUri ? (image.match(/^data:([^;,]+)/) || [, '?'])[1] : 'raw-base64'
    dlog.step('/predict → request (live backend)', {
      url,
      age,
      sex,
      ethnicity,
      bbox: bbox || '(none — whole image)',
      person_calibration: person_calibration ? 'included' : 'none',
      imageFormat, // e.g. image/jpeg — if this is image/heic etc. the backend can't decode it
      imageIsDataUri: isDataUri,
      imageChars: image ? image.length : 0,
    })

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(6000),
    })
    if (!res.ok) {
      // Surface the backend's actual error (e.g. "cannot identify image file").
      const errText = await res.text().catch(() => '')
      throw new Error(`backend ${res.status}${errText ? ` — ${errText.slice(0, 200)}` : ''}`)
    }
    const data = await res.json()

    // Out-of-distribution / unreadable image: the model returns no number. Do NOT
    // coerce Hb to 0 (which would mis-render as "Hb 0.0, clear").
    if (data.verdict === 'invalid' || data.Hb_estimate == null) {
      dlog.real('/predict ← INVALID (out-of-distribution, retake)', { verdict: data.verdict, reason: data.reason })
      return { verdict: 'invalid', reason: data.reason, source: 'real' }
    }

    dlog.real('/predict ← raw response', {
      Hb_estimate: data.Hb_estimate,
      verdict: data.verdict,
      refer: data.refer != null ? data.refer : data.flag,
      hb_std: data.hb_std,
      confidence: data.confidence,
      anemic_threshold: data.anemic_threshold,
      features: data.features,
      model: data.model,
    })

    return {
      Hb_estimate: Number(data.Hb_estimate),
      verdict: data.verdict, // "low" | "borderline" | "clear" — from API
      refer: data.refer != null ? data.refer : data.flag, // from API (flag = back-compat alias)
      confidence: data.confidence != null ? Number(data.confidence) : null,
      band: data.hb_std != null ? Number(data.hb_std) : null, // ± band
      threshold: data.anemic_threshold != null ? Number(data.anemic_threshold) : null,
      refer_margin: data.refer_margin != null ? Number(data.refer_margin) : null,
      // The model's ACTUAL ROI color features (so the screen matches the model).
      features: data.features || null,
      // Per-prediction Shapley attributions (baseline_hb → contributions → final_hb).
      explanation: data.explanation || null,
      source: 'real',
    }
  } catch (err) {
    // Backend down/blocked → identical canned default so the demo always runs.
    const r = localMockPredict(scenarios.default, 'js-mock')
    dlog.warn('/predict FAILED → OFFLINE FALLBACK (canned MOCK, not the real model)', {
      reason: err.message,
      url,
      fallbackScenario: scenarios.default,
      result: r,
    })
    return r
  }
}

/**
 * fit_personal_calibration(true_device_Hb, camera_Hb) -> correction (REAL).
 * Calls the backend /calibrate (single source of truth); falls back to a local
 * single-point offset if the backend is unreachable. The returned object is what
 * you store and send back as `person_calibration` on the next /predict.
 */
export async function fitPersonalCalibration(trueDeviceHb, cameraHb) {
  const url = `${apiBase()}/calibrate`
  try {
    dlog.step('/calibrate → request', { url, true_device_Hb: Number(trueDeviceHb), camera_Hb: Number(cameraHb) })
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ true_device_Hb: Number(trueDeviceHb), camera_Hb: Number(cameraHb) }),
      signal: AbortSignal.timeout(4000),
    })
    if (!res.ok) throw new Error(`backend ${res.status}`)
    const data = await res.json() // { mode, offset, scale, n }
    dlog.real('/calibrate ← response', data)
    return data
  } catch (err) {
    const r = { mode: 'offset', offset: round2(Number(trueDeviceHb) - Number(cameraHb)), scale: 1, n: 1 }
    dlog.warn('/calibrate FAILED → local offset fallback (not the backend)', { reason: err.message, result: r })
    return r
  }
}

/** apply_calibration(camera_Hb, correction) -> calibrated_Hb (REAL). */
export function applyCalibration(cameraHb, correction) {
  if (!correction) return round1(Number(cameraHb))
  const scale = correction.scale != null ? Number(correction.scale) : 1
  const offset = correction.offset != null ? Number(correction.offset) : 0
  return round1(Number(cameraHb) * scale + offset)
}

/**
 * Ping the configured backend /health (same base URL predict() uses — localhost on
 * desktop, the HTTPS backend tunnel on the phone). Returns { ok, model, base }.
 * ok=false means the live model is unreachable and predict() will use the fallback.
 */
export async function checkHealth() {
  const base = apiBase()
  try {
    const res = await fetch(`${base}/health`, { signal: AbortSignal.timeout(5000) })
    if (!res.ok) throw new Error(`status ${res.status}`)
    const data = await res.json().catch(() => ({}))
    dlog.real('/health ← backend LIVE', { url: `${base}/health`, model: data.model })
    return { ok: true, model: data.model || null, base }
  } catch (err) {
    dlog.warn('/health ← backend UNREACHABLE (results will use the offline fallback)', {
      url: `${base}/health`,
      reason: err.message,
    })
    return { ok: false, model: null, base }
  }
}

/**
 * analyzeLabReport(file) -> { summary, detailed_summary, biomarkers }
 * Sends a PDF to POST /analyze-lab-report (multipart). The OpenAI key lives ONLY
 * on the backend — the frontend just sends the file. Same base URL logic as predict.
 * Throws Error(message) on any non-2xx or { error } response; caller shows a
 * friendly Healy message.
 */
export async function analyzeLabReport(file) {
  const url = `${apiBase()}/analyze-lab-report`
  const form = new FormData()
  form.append('file', file, file.name || 'report.pdf')
  dlog.step('/analyze-lab-report → request (multipart)', {
    url,
    fileName: file.name,
    type: file.type,
    sizeKB: Math.round((file.size || 0) / 1024),
  })
  // Do NOT set Content-Type — the browser adds the multipart boundary.
  // Generous timeout: server-side OpenAI analysis can take a while.
  const res = await fetch(url, { method: 'POST', body: form, signal: AbortSignal.timeout(120000) })
  const data = await res.json().catch(() => ({}))
  if (!res.ok || data.error) {
    dlog.warn('/analyze-lab-report FAILED', { status: res.status, error: data.error })
    const err = new Error(data.error || `backend ${res.status}`)
    err.status = res.status
    throw err
  }
  dlog.real('/analyze-lab-report ← response', {
    biomarkers: (data.biomarkers || []).length,
    summaryChars: (data.summary || '').length,
    detailedChars: (data.detailed_summary || '').length,
  })
  return data
}

/**
 * askHealthQuestion(question, context) -> { answer }
 * Free-text Q&A grounded in the user's lab results. context (optional) =
 * { summary, detailed_summary, biomarkers }. Same base URL logic as predict.
 * Throws Error(message) on any non-2xx / { error } so the caller can show a
 * friendly Healy message.
 */
export async function askHealthQuestion(question, context) {
  const url = `${apiBase()}/ask-health-question`
  const body = { question }
  if (context) body.context = context
  dlog.step('/ask-health-question → request', { url, question, hasContext: !!context })
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(120000),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok || data.error) {
    dlog.warn('/ask-health-question FAILED', { status: res.status, error: data.error })
    const err = new Error(data.error || `backend ${res.status}`)
    err.status = res.status
    throw err
  }
  dlog.real('/ask-health-question ← response', { answerChars: (data.answer || '').length })
  return data
}

/**
 * requestActionPlan(lab, signals) -> { action_plan, mensa_menu_used }
 * lab = { summary, detailed_summary, biomarkers }; signals = demo fixtures.
 * Same base URL logic as predict. Throws Error(message) on non-2xx / { error }.
 */
export async function requestActionPlan(lab, signals) {
  const url = `${apiBase()}/generate-action-plan`
  dlog.step('/generate-action-plan → request', {
    url,
    biomarkers: (lab?.biomarkers || []).length,
    signals,
  })
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lab, signals }),
    signal: AbortSignal.timeout(120000),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok || data.error) {
    dlog.warn('/generate-action-plan FAILED', { status: res.status, error: data.error })
    const err = new Error(data.error || `backend ${res.status}`)
    err.status = res.status
    throw err
  }
  dlog.real('/generate-action-plan ← response', {
    mensa_menu_used: data.mensa_menu_used,
    categories: Object.keys(data.action_plan || {}),
  })
  return data
}

// Scenario metadata for the UI (device prefill, dev toggle).
export function scenarioMeta(key) {
  return pickScenario(key)
}
export const scenarioKeys = Object.keys(scenarios.scenarios)
export const defaultScenario = scenarios.default

const round1 = (x) => Math.round(x * 10) / 10
const round2 = (x) => Math.round(x * 100) / 100

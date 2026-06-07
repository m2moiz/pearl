import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import {
  predict,
  fitPersonalCalibration,
  applyCalibration,
  scenarioMeta,
  analyzeLabReport,
  askHealthQuestion,
  requestActionPlan,
} from './api/predict.js'
import { dlog } from './lib/devlog.js'
import { SEX_OPTIONS, lines } from './flow/script.js'

import MessageBubble from './components/MessageBubble.jsx'
import QuickReplies from './components/QuickReplies.jsx'
import ChatTextInput from './components/ChatTextInput.jsx'
import CameraCapture from './components/CameraCapture.jsx'
import DeviceEntry from './components/DeviceEntry.jsx'
import ResultCard from './components/ResultCard.jsx'
import AnalysisCard from './components/AnalysisCard.jsx'
import ExplainPanel from './components/ExplainPanel.jsx'
import CalibrationCard from './components/CalibrationCard.jsx'
import BookingCTA from './components/BookingCTA.jsx'
import SchedulePicker from './components/SchedulePicker.jsx'
import BookingDetailsCard from './components/BookingDetailsCard.jsx'
import BookingActions from './components/BookingActions.jsx'
import LabSummaryCard from './components/LabSummaryCard.jsx'
import FullReportModal from './components/FullReportModal.jsx'
import QuestionDock from './components/QuestionDock.jsx'
import ActionPlanCard from './components/ActionPlanCard.jsx'
import HealyAvatar from './components/HealyAvatar.jsx'
import BackendStatus from './components/BackendStatus.jsx'
import ResidentPicker, { RESIDENTS as RESIDENT_SEED, statusFromVerdict } from './components/ResidentPicker.jsx'
import ResidentRecord from './components/ResidentRecord.jsx'
import ResidentAvatar from './components/ResidentAvatar.jsx'
// Lazy-loaded so pdf.js only downloads on the first lab-report upload (keeps the
// initial bundle light on phones).
const ScanningOverlay = lazy(() => import('./components/ScanningOverlay.jsx'))

// Hong Kong lab for the confirmatory blood panel (CBC + ferritin + thalassemia).
const LAB_NAME = 'Hong Kong Sanatorium & Hospital'
const LAB_ADDRESS = '2 Village Road, Happy Valley, Hong Kong'
const LAB_LOCATION = `${LAB_NAME}, ${LAB_ADDRESS}`
// Demo fixtures for the action plan — Google Calendar / Whoop are NOT real fetches.
const ACTION_PLAN_SIGNALS = {
  calendar_free_slots: ['Mon 18:00', 'Thu 18:00', 'Sun 18:00'],
  sleep: { avg_hours: 6, note: 'sleeping ~6h/night, should increase' },
}
// Cosmetic staged loading (single backend call) — advance on a timer, hold on the last.
// Cosmetic staged loader labels — elder-care appropriate (no Google Calendar / Whoop).
// The final stage is personalized with the resident's name.
const actionPlanStages = (name) => [
  "Fetching this week's meal plan…",
  'Checking the previous screenings…',
  `Creating ${name ? `${name}'s` : "the resident's"} care plan…`,
]

// ── TEMP demo offset ───────────────────────────────────────────────────────
// Add a fixed amount to the photo-predicted hemoglobin until asked to remove it.
// Applied ONCE to the predict() result (the single source), so it propagates
// coherently to the result card, the "why" explanation, the device prefill, and
// calibration. The verdict/refer branch is re-derived from the shifted value using
// the SAME zones the result card draws (low < threshold ≤ borderline < threshold +
// refer_margin ≤ clear), so nothing looks contradictory. DELETE this constant, the
// applyCameraHbOffset() function, and its call in onCapture() to revert.
const CAMERA_HB_OFFSET = 3 // g/dL — remove when no longer wanted
function applyCameraHbOffset(result) {
  if (!CAMERA_HB_OFFSET || !result || result.Hb_estimate == null) return result
  result.Hb_estimate = Number(result.Hb_estimate) + CAMERA_HB_OFFSET
  const thr = result.threshold
  if (thr != null) {
    const margin = Number(result.refer_margin ?? 0)
    const hb = result.Hb_estimate
    result.verdict = hb < thr ? 'low' : hb < thr + margin ? 'borderline' : 'clear'
    result.refer = hb < thr + margin
  }
  // Shift the explanation walk so its hero lands on the same (offset) number.
  if (result.explanation) {
    if (result.explanation.baseline_hb != null) result.explanation.baseline_hb += CAMERA_HB_OFFSET
    if (result.explanation.final_hb != null) result.explanation.final_hb += CAMERA_HB_OFFSET
  }
  return result
}

const fmtDate = (d) => {
  try {
    return new Date(`${d}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
  } catch (e) {
    return d
  }
}
// Local-time YYYY-MM-DD stamp for "last screened" on the roster.
const toISODate = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

// ── wizard step model ───────────────────────────────────────────────────────
// The horizontal pager is a PURE FUNCTION of `phase` (the single source of truth).
// Each named step is one full-width screen in the track; `stepIndexFromPhase`
// turns the current phase into the track's translateX index. Transient phases
// ('none' while an async beat runs) keep the previously-visible step so the track
// doesn't jump back to the roster.
const STEPS = [
  'roster', // 0
  'profile', // 1 — boot/name/age/sex/eth onboarding
  'camera', // 2
  'cameraResult', // 3
  'device', // 4
  'calibration', // 5 — finalAnemic (calibration card + booking CTA)
  'schedule', // 6
  'booked', // 7
  'postReport', // 8 — lab summary + yes/no
  'questions', // 9 — the one real chat screen
  'done', // 10
]
const STEP_INDEX = STEPS.reduce((m, name, i) => ((m[name] = i), m), {})

function stepNameFromPhase(phase) {
  switch (phase) {
    case 'roster':
      return 'roster'
    case 'boot':
    case 'name':
    case 'age':
    case 'sex':
    case 'eth':
      return 'profile'
    case 'camera':
      return 'camera'
    case 'cameraResult':
      return 'cameraResult'
    case 'device':
    case 'calibrate':
      return 'device'
    case 'finalAnemic':
      return 'calibration'
    case 'schedule':
      return 'schedule'
    case 'booked':
      return 'booked'
    case 'postReport':
      return 'postReport'
    case 'questions':
      return 'questions'
    case 'done':
      return 'done'
    default:
      return null // 'none' and any transient — caller keeps the last visible step
  }
}

export default function App() {
  const [messages, setMessages] = useState([]) // ONLY the questions chat reads this now
  const [phase, setPhase] = useState('roster')
  const [busy, setBusy] = useState(false)
  const [planGenerated, setPlanGenerated] = useState(false) // hide the "Generate action plan" button once a plan exists
  const [profile, setProfile] = useState({})
  const [cameraResult, setCameraResult] = useState(null)
  const [deviceHb, setDeviceHb] = useState(null)
  const [reportModal, setReportModal] = useState(null) // { summary, biomarkers, model } | null
  const [scenario, setScenario] = useState('live') // 'live' = real model · 'anemic'/'normal' = forced
  const [residents, setResidents] = useState(RESIDENT_SEED) // care-dashboard roster status (session-only)
  const [recordResident, setRecordResident] = useState(null) // resident whose past-results record is open, or null
  const [scanFile, setScanFile] = useState(null) // PDF being analyzed → full-screen scanning overlay, or null

  // Dedicated state slots that replace the transient cards previously pushed onto
  // messages[]. Each step screen reads its own slot — no coupling to message order.
  const [analysisImage, setAnalysisImage] = useState(null) // { image, roi }
  const [calibration, setCalibration] = useState(null) // { calibratedHb, note, method, cameraHb, threshold, refer_margin }
  const [booking, setBooking] = useState(null) // { location, date, time }
  const [labSummary, setLabSummary] = useState(null) // { summary, detailed_summary, biomarkers }
  const [askLoading, setAskLoading] = useState(false) // questions chat: a Q&A answer is in flight

  const idRef = useRef(0)
  const scenarioRef = useRef('live')
  const profileRef = useRef({})
  const cameraRef = useRef(null)
  const deviceRef = useRef(null)
  const personCalibrationRef = useRef(null) // {mode,offset,scale,n} → sent on later /predict
  const labContextRef = useRef(null) // { summary, detailed_summary, biomarkers } for Q&A grounding
  const questionsScrollRef = useRef(null) // pin-to-bottom only on the questions chat panel
  const pendingTopScrollRef = useRef(null) // when set, scroll the chat to THIS message's top (action plan)
  const lastStepRef = useRef(0) // last real (non-transient) step index, for 'none'/transient phases
  const started = useRef(false)

  // Back-navigation history. goPhase() is the single FORWARD primitive: it pushes
  // the phase we're leaving onto the stack, then advances. goBack() pops it. The
  // header Back chevron is shown whenever the stack is non-empty (i.e. off the
  // roster). `histLen` is mirrored into render state purely so the chevron's
  // visibility re-renders; navigation truth lives in historyRef.
  const historyRef = useRef([])
  const [histLen, setHistLen] = useState(0)

  // Forward navigation: remember where we came from, then advance. Pass a phase
  // string. Internal/transient hops (retake → 'camera', error → 'booked', the
  // transient 'none') intentionally use setPhase directly so Back skips them.
  function goPhase(next) {
    setPhase((cur) => {
      if (next !== cur) {
        historyRef.current.push(cur)
        setHistLen(historyRef.current.length)
      }
      return next
    })
  }

  // Back: pop the last phase and restore it. No-op on the first screen. Captured
  // results (cameraResult, calibration, booking, labSummary) are NOT cleared —
  // going back lets the operator review/redo a step without losing data.
  function goBack() {
    if (historyRef.current.length === 0) return
    const prev = historyRef.current.pop()
    setHistLen(historyRef.current.length)
    setBusy(false)
    dlog.step('nav · back', { to: prev })
    setPhase(prev)
  }

  const nextId = () => ++idRef.current

  // ── chat primitives (questions screen ONLY) ──────────────────────────────
  function pushUser(text) {
    setMessages((m) => [...m, { id: nextId(), role: 'user', kind: 'text', text }])
  }
  function pushHealyText(text, mood = 'caring') {
    setMessages((m) => [...m, { id: nextId(), role: 'healy', kind: 'text', text, mood }])
  }
  function pushCard(card) {
    const id = nextId()
    setMessages((m) => [...m, { id, role: 'healy', kind: 'card', card }])
    return id
  }
  function pushLoadingCard(label = 'Pearl is thinking…') {
    const id = nextId()
    setMessages((m) => [...m, { id, role: 'healy', kind: 'card', card: { type: 'loading', label } }])
    return id
  }
  function removeMessage(id) {
    setMessages((m) => m.filter((x) => x.id !== id))
  }
  function updateLoadingLabel(id, label) {
    setMessages((m) => m.map((x) => (x.id === id ? { ...x, card: { ...x.card, label } } : x)))
  }

  // ── flow: roster (resident selection) ─────────────────────────────────────
  function onSelectResident(r) {
    // Prefill the known profile. These values flow into /predict as age/sex/ethnicity
    // exactly like a manually-entered profile — nothing about the model path changes.
    const p = { id: r.id, name: r.name, ageYears: r.age, ageLabel: String(r.age), sex: r.sex, ethnicity: r.ethnicity }
    profileRef.current = p
    setProfile(p)
    dlog.step('resident selected — straight to camera (intro chat skipped; instruction shown as a camera overlay)', {
      name: r.name,
      ageYears: r.age,
      sex: r.sex,
      ethnicity: r.ethnicity,
    })
    // No intro chat for a known resident — open the camera immediately. The capture
    // guidance appears as an auto-dismissing overlay on the camera view itself.
    setBusy(false)
    goPhase('camera')
  }

  function onAddNewResident() {
    dlog.step('roster · "Add new resident" → manual onboarding (name → age → sex → background)')
    // Start a fresh profile so a previously-selected roster resident's name/avatar
    // doesn't bleed into the new manual onboarding.
    profileRef.current = {}
    setProfile({})
    enterGreet() // existing manual flow: name → age → sex → background → camera
  }

  // ── flow: profile ────────────────────────────────────────────────────────
  function enterGreet() {
    setBusy(false)
    // Single, deterministic transition to the first onboarding screen. (Previously
    // this set 'boot' first and then 'name' in the same batch — the phantom 'boot'
    // was immediately overwritten and never rendered; collapsing to one setPhase
    // removes the ambiguity so the pager always slides to the profile step.)
    goPhase('name') // manual flow asks the resident's name first
  }

  function onNameText(text) {
    const name = String(text).trim()
    // Frontend-only — the name is never sent to /predict (which uses age/sex/ethnicity).
    const p = { ...profileRef.current, name }
    profileRef.current = p
    setProfile(p)
    dlog.step('onboarding · resident name captured (frontend only — not sent to /predict)', { name })
    enterAge()
  }

  function enterAge() {
    setBusy(false)
    goPhase('age')
  }

  function onAgeText(text) {
    const n = parseInt(String(text).replace(/[^0-9]/g, ''), 10)
    // Light guard so a typo doesn't send NaN to /predict — nudge for a number.
    if (!Number.isFinite(n) || n < 1 || n > 120) {
      setPhase('age')
      return
    }
    const p = { ...profileRef.current, ageYears: n, ageLabel: String(n) }
    profileRef.current = p
    setProfile(p)
    dlog.step('onboarding · age captured (free text)', { input: text, ageYears: n })
    enterSex()
  }
  function enterSex() {
    setBusy(false)
    goPhase('sex')
  }

  function onSex(opt) {
    const p = { ...profileRef.current, sex: opt.value }
    profileRef.current = p
    setProfile(p)
    dlog.step('onboarding · sex captured', { sex: opt.value })
    enterEth()
  }
  function enterEth() {
    setBusy(false)
    goPhase('eth')
  }

  function onEthText(text) {
    // Free text sent straight to /predict as `ethnicity` (no coded enum).
    const p = { ...profileRef.current, ethnicity: text }
    profileRef.current = p
    setProfile(p)
    dlog.step('onboarding · background captured (free text) — profile complete', {
      ageYears: p.ageYears,
      sex: p.sex,
      ethnicity: p.ethnicity,
    })
    enterCamera()
  }

  // ── flow: camera (Tier 1) ────────────────────────────────────────────────
  function enterCamera() {
    setBusy(false)
    goPhase('camera')
  }

  async function onCapture(dataUrl, roi = {}) {
    setBusy(true)
    const p = profileRef.current
    dlog.step('photo captured/uploaded', {
      imageDims: roi.dims ? `${roi.dims.w}×${roi.dims.h}px` : 'unknown',
      roiBoxFractional: roi.boxNorm,
      bboxPixels: roi.bbox,
      scenario: scenarioRef.current,
    })
    // Kick off the prediction. The user-selected ROI is sent as the integer-pixel
    // bbox so the model reads that exact region.
    const result = await predict(dataUrl, p.ageYears, p.sex, p.ethnicity, {
      __scenario: scenarioRef.current,
      bbox: roi.bbox,
      person_calibration: personCalibrationRef.current, // null until calibrated
    })

    // Out-of-distribution / unreadable image: the model returns no number. Ask the
    // user to retake — no analysis, no result, no refer branch.
    if (result.verdict === 'invalid') {
      dlog.warn('camera tier · INVALID image → asking for retake', { reason: result.reason })
      setPhase('camera') // re-open the camera
      setBusy(false)
      return
    }

    // TEMP demo offset (remove when asked) — bump the photo-predicted Hb at the
    // single source so every downstream view stays consistent.
    applyCameraHbOffset(result)
    if (CAMERA_HB_OFFSET) dlog.step(`TEMP demo offset applied: photo Hb +${CAMERA_HB_OFFSET} g/dL`, { Hb_estimate: result.Hb_estimate, verdict: result.verdict, refer: result.refer })

    // Make the provenance of this result unmistakable in the console.
    const provenance = `camera tier · result is ${result.source === 'real' ? 'from the REAL model' : 'a MOCK (offline fallback or dev-toggle)'}`
    const summary = { source: result.source, verdict: result.verdict, Hb: result.Hb_estimate, band: result.band, refer: result.refer }
    if (result.source === 'real') dlog.real(provenance, summary)
    else dlog.mock(provenance, summary)

    setCameraResult(result)
    cameraRef.current = result
    // Care-dashboard: record this resident's latest screening status (session state)
    // so returning to the roster shows the new verdict. Roster residents only.
    const rosterId = profileRef.current?.id
    if (rosterId) {
      const status = statusFromVerdict(result.verdict)
      const screenedOn = toISODate(new Date())
      setResidents((rs) => rs.map((r) => (r.id === rosterId ? { ...r, status, lastScreened: screenedOn } : r)))
      dlog.step('roster · resident status updated from this screening', { id: rosterId, verdict: result.verdict, status })
    }
    // The captured photo + ROI for the analysis hero on the result screen.
    setAnalysisImage({ image: dataUrl, roi: roi.boxNorm })
    if (result.explanation) {
      dlog.step('explanation attached (Shapley waterfall)', {
        baseline_hb: result.explanation.baseline_hb,
        final_hb: result.explanation.final_hb,
        groups: (result.explanation.contributions || []).map((c) => `${c.group}:${c.delta}`),
      })
    }
    // refer (from the API) drives the branch — nothing re-derived locally.
    if (result.refer) {
      dlog.step('branch: REFER=true → device confirmation → calibration → booking', { verdict: result.verdict })
      goPhase('cameraResult') // → device confirmation → calibration → booking
    } else {
      dlog.step('branch: REFER=false → reassurance + monitoring (no device, no booking)', { verdict: result.verdict })
      goPhase('done') // clear: reassurance + monitoring, no device, no booking
    }
    setBusy(false)
  }

  function onContinueCamera() {
    enterDevice()
  }

  // ── flow: device (Tier 2) ────────────────────────────────────────────────
  function enterDevice() {
    // No intro chat — the AllTest entry card itself carries the instruction.
    goPhase('device')
  }

  async function onDevice(num) {
    setBusy(true)
    dlog.step('device reading entered (AllTest — real measurement)', { deviceHb: num })
    // /calibrate is the source of truth — render the backend's blended calibrated_Hb,
    // never compute the blend on the client. Local offset only if the backend is down.
    const correction = await fitPersonalCalibration(num, cameraRef.current.Hb_estimate)
    const calibratedHb =
      correction.calibrated_Hb != null
        ? Number(correction.calibrated_Hb)
        : applyCalibration(cameraRef.current.Hb_estimate, correction)
    // Store mode/offset/scale/n; sent as person_calibration on later /predict calls.
    personCalibrationRef.current = {
      mode: correction.mode,
      offset: correction.offset,
      scale: correction.scale,
      n: correction.n,
    }
    dlog.step('/calibrate · backend blended value (not computed on client)', {
      deviceHb: num,
      cameraEstimate: cameraRef.current.Hb_estimate,
      calibrated_Hb: calibratedHb,
      calibration_applied: correction.calibration_applied,
      person_calibration: personCalibrationRef.current,
    })
    setDeviceHb(num)
    deviceRef.current = num
    enterCalibrated(calibratedHb, correction)
  }

  // ── flow: calibrated result → booking ────────────────────────────────────
  function enterCalibrated(calibratedHb, correction) {
    const cam = cameraRef.current
    setCalibration({
      calibratedHb,
      note: correction.note,
      method: correction.method,
      // For the calibration "correction" animation — all backend values, nothing re-derived.
      cameraHb: cam.Hb_estimate,
      threshold: cam.threshold,
      refer_margin: cam.refer_margin,
    })
    // Referral message + blood-panel details + booking action all live in the
    // BookingCTA card (no duplicate chat line).
    setBusy(false)
    goPhase(cam.refer ? 'finalAnemic' : 'done') // device step only reached when refer
  }

  // ── flow: lab booking → schedule → confirmed → upload report ──────────────
  function onBook() {
    enterSchedule()
  }
  function enterSchedule() {
    setBusy(false)
    goPhase('schedule')
  }

  function onConfirmSchedule(date, time) {
    enterBooked(date, time)
  }
  function enterBooked(date, time) {
    setBooking({ location: LAB_LOCATION, date, time })
    dlog.step('lab appointment booked', { location: LAB_LOCATION, date, time })
    setBusy(false)
    goPhase('booked')
  }

  function onReschedule() {
    enterSchedule()
  }
  function onCancelBooking() {
    setBusy(false)
    setPhase('done')
  }

  async function onUploadReport(file) {
    setBusy(true) // hides the booking actions while processing
    setScanFile(file) // full-screen scanning overlay renders the real PDF's first page
    try {
      const data = unwrapLabReport(await analyzeLabReport(file))
      setScanFile(null)
      // Store the context so follow-up questions are grounded in the user's results.
      labContextRef.current = {
        summary: data.summary,
        detailed_summary: data.detailed_summary,
        biomarkers: data.biomarkers,
      }
      setLabSummary({ summary: data.summary, detailed_summary: data.detailed_summary, biomarkers: data.biomarkers })
      goPhase('postReport') // → questions or action plan
    } catch (err) {
      setScanFile(null)
      dlog.warn('lab report analysis failed', { error: err.message })
      setPhase('booked') // retry / reschedule / cancel
    }
    setBusy(false)
  }

  // ── flow: post-report questions + action plan ────────────────────────────
  function onPostReportChoice(opt) {
    if (opt.value === 'yes') {
      enterQuestions()
      onGenerateActionPlan(true)
    } else {
      enterQuestions()
    }
  }
  function enterQuestions() {
    setBusy(false)
    goPhase('questions')
  }

  async function onAskQuestion(text) {
    pushUser(text)
    setAskLoading(true) // dock stays; a loading bubble shows in the thread
    const loadingId = pushLoadingCard('Pearl is thinking…')
    try {
      const data = await askHealthQuestion(text, labContextRef.current)
      removeMessage(loadingId)
      pushHealyText(data.answer || "I don't have an answer for that one.", 'caring')
    } catch (err) {
      removeMessage(loadingId)
      pushHealyText(lines.questionError(err.message)[0].text, 'caring')
    }
    setAskLoading(false)
  }

  // Always-available action plan trigger (from the "Yes" option OR the persistent
  // button in the question dock).
  function onGenerateActionPlan() {
    generateActionPlan()
  }
  async function generateActionPlan() {
    setAskLoading(true)
    // Cosmetic staged loader: one backend call, labels cycle on a timer.
    const stages = actionPlanStages(profileRef.current?.name)
    const loadingId = pushLoadingCard(stages[0])
    let i = 0
    const timer = setInterval(() => {
      i = Math.min(i + 1, stages.length - 1) // advance, hold on the last
      updateLoadingLabel(loadingId, stages[i])
    }, 1400)
    try {
      const data = await requestActionPlan(labContextRef.current, ACTION_PLAN_SIGNALS)
      clearInterval(timer)
      removeMessage(loadingId)
      // Land the user on the TOP of the plan (Nutrition first), not pinned to the bottom.
      pendingTopScrollRef.current = pushCard({ type: 'actionPlan', props: { plan: data.action_plan, mensaUsed: data.mensa_menu_used } })
      setPlanGenerated(true) // plan delivered — drop the persistent generate button
    } catch (err) {
      clearInterval(timer)
      removeMessage(loadingId)
      pushHealyText(lines.actionPlanError(err.message)[0].text, 'caring')
    }
    setAskLoading(false)
  }

  // ── controls ─────────────────────────────────────────────────────────────
  function onScenarioChange(key) {
    setScenario(key)
    scenarioRef.current = key
    dlog.toggle(`dev toggle → "${key}"`, {
      mode: key === 'live' ? 'LIVE — calls the real backend model' : `forced MOCK scenario "${key}" (canned, no backend)`,
    })
  }

  function restart() {
    setMessages([])
    setProfile({})
    profileRef.current = {}
    setCameraResult(null)
    cameraRef.current = null
    setDeviceHb(null)
    deviceRef.current = null
    personCalibrationRef.current = null
    labContextRef.current = null
    setPlanGenerated(false)
    // Reset the dedicated card slots too.
    setAnalysisImage(null)
    setCalibration(null)
    setBooking(null)
    setLabSummary(null)
    setAskLoading(false)
    idRef.current = 0
    historyRef.current = [] // roster is the root — clear back-history
    setHistLen(0)
    setPhase('roster') // back to the roster to pick another resident
  }

  // The resident roster is the initial screen; the conversation starts when a
  // resident is selected (or "Add new resident" opens manual onboarding).
  useEffect(() => {
    if (started.current) return
    started.current = true
    dlog.step('Pearl demo started · showing resident roster · verbose dev logging is ON (set VITE_DEV_LOG=off to silence)')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Pin the questions chat to the newest message (the only scrolling thread now).
  useEffect(() => {
    if (phase !== 'questions') return
    const el = questionsScrollRef.current
    if (!el) return
    // After the action plan card is added, land on its TOP (header → Nutrition) so the
    // user sees the first category without scrolling up. Otherwise pin to the bottom.
    const topId = pendingTopScrollRef.current
    if (topId != null) {
      const node = el.querySelector(`[data-mid="${topId}"]`)
      if (node) {
        pendingTopScrollRef.current = null
        el.scrollTop += node.getBoundingClientRect().top - el.getBoundingClientRect().top - 8
      }
      return // don't pin to bottom on this update
    }
    el.scrollTop = el.scrollHeight
  }, [messages, phase, askLoading])

  // ── active step (pure function of phase; transient phases hold last step) ──
  const stepName = stepNameFromPhase(phase)
  const activeIndex = stepName != null ? STEP_INDEX[stepName] : lastStepRef.current
  const prevActiveIndex = lastStepRef.current
  if (stepName != null) lastStepRef.current = activeIndex
  // Off-screen panels render NOTHING (so their inputs/effects don't run while
  // hidden — e.g. the booking upload <input> must not steal a camera upload).
  // The active panel and the one we just slid away from stay live so the
  // horizontal transition reveals real content on both sides during the 320ms slide.
  const liveIndex = (i) => i === activeIndex || i === prevActiveIndex

  // ── per-step Healy guide line (header subtitle, not a chat thread) ─────────
  function stepPrompt() {
    const name = profile.name
    switch (phase) {
      case 'name':
        return lines.greet()[1].text
      case 'age':
        return lines.askAge(name)[0].text
      case 'sex':
        return lines.askSex()[0].text
      case 'eth':
        return lines.askEth()[0].text
      case 'camera':
        return 'Line up the resident’s lower eyelid in the oval, then capture.'
      case 'cameraResult':
        return cameraResult?.refer
          ? 'Screening flag — let’s confirm it with the finger-prick test.'
          : 'Within the normal range — no referral needed.'
      case 'device':
        return lines.deviceIntro()[0].text
      case 'finalAnemic':
        return 'Calibrated to this resident — here’s the next step.'
      case 'schedule':
        return 'Pick a date and time for the confirmatory blood test.'
      case 'booked':
        return 'Booked. Upload the lab PDF here when the results are back.'
      case 'postReport':
        return lines.postReportPrompt()[0].text
      case 'questions':
        return lines.questionsIntro()[0].text
      case 'done':
        return cameraResult?.refer ? 'All set — you can start over anytime.' : 'Routine screening helps catch anemia early.'
      default:
        return 'Elder-care anemia screening'
    }
  }

  // ── per-step body renderers ──────────────────────────────────────────────
  function renderRosterBody() {
    return (
      <ResidentPicker
        residents={residents}
        onSelect={onSelectResident}
        onOpenRecord={(r) => setRecordResident(r)}
        onAddNew={onAddNewResident}
      />
    )
  }

  function renderProfileBody() {
    const recap = [
      profile.name && { k: 'Name', v: profile.name },
      profile.ageLabel && { k: 'Age', v: profile.ageLabel },
      profile.sex && { k: 'Sex', v: profile.sex },
    ].filter(Boolean)
    return (
      <div className="space-y-4">
        {recap.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {recap.map((r) => (
              <span
                key={r.k}
                className="inline-flex items-center gap-1.5 rounded-full border border-heal-line bg-card px-3 py-1.5 text-[12px] font-semibold text-heal-ink shadow-soft"
              >
                <span className="text-heal-muted">{r.k}</span>
                <span className="capitalize">{r.v}</span>
              </span>
            ))}
          </div>
        )}
        <div className="rounded-3xl border border-heal-line bg-card p-5 shadow-soft">
          <p className="text-[15px] font-semibold leading-relaxed text-heal-ink">{stepPrompt()}</p>
        </div>
      </div>
    )
  }

  function renderCameraResultBody() {
    if (!cameraResult) return null
    return (
      <div className="space-y-3">
        {analysisImage && <AnalysisCard image={analysisImage.image} roi={analysisImage.roi} />}
        <ResultCard
          variant="camera"
          title="Camera screening estimate"
          subtitle="Tier 1 · non-invasive"
          hb={cameraResult.Hb_estimate}
          band={cameraResult.band}
          verdict={cameraResult.verdict}
          confidence={cameraResult.confidence}
          threshold={cameraResult.threshold}
          refer_margin={cameraResult.refer_margin}
          source={cameraResult.source}
        />
        {cameraResult.explanation && (
          <ExplainPanel explanation={cameraResult.explanation} confidence={cameraResult.confidence} />
        )}
      </div>
    )
  }

  function renderDeviceBody() {
    // Live mode: anchor the prefill to the real camera estimate (calibration stays
    // coherent). Forced scenarios: use the scenario's prefill. Editable.
    const devDefault =
      scenarioRef.current === 'live' && cameraRef.current
        ? Math.round(cameraRef.current.Hb_estimate * 10) / 10
        : scenarioMeta(scenarioRef.current).device_prefill
    return (
      <div className="space-y-3">
        <div className="rounded-3xl border border-heal-line bg-card p-5 shadow-soft">
          <p className="text-[15px] font-semibold leading-relaxed text-heal-ink">{stepPrompt()}</p>
        </div>
        <DeviceEntry defaultValue={devDefault} onSubmit={onDevice} />
      </div>
    )
  }

  function renderCalibrationBody() {
    if (!calibration) return null
    return (
      <div className="space-y-3">
        <CalibrationCard {...calibration} />
        <BookingCTA name={profile.name} onChoose={onBook} />
      </div>
    )
  }

  function renderScheduleBody() {
    return (
      <div className="space-y-3">
        <div className="rounded-3xl border border-heal-line bg-card p-5 shadow-soft">
          <p className="text-[15px] font-semibold leading-relaxed text-heal-ink">{stepPrompt()}</p>
        </div>
        <SchedulePicker name={LAB_NAME} address={LAB_ADDRESS} onConfirm={onConfirmSchedule} />
      </div>
    )
  }

  function renderBookedBody() {
    return (
      <div className="space-y-3">
        {booking && <BookingDetailsCard {...booking} />}
        <BookingActions onCancel={onCancelBooking} onReschedule={onReschedule} onUpload={onUploadReport} />
      </div>
    )
  }

  function renderLabBody() {
    if (!labSummary) return null
    return (
      <div className="space-y-3">
        <LabSummaryCard {...labSummary} onSeeFullReport={() => setReportModal(labSummary)} />
        <QuickReplies
          cols={2}
          options={[
            { label: 'Yes, build their plan', value: 'yes' },
            { label: 'No, questions first', value: 'no' },
          ]}
          onSelect={onPostReportChoice}
        />
      </div>
    )
  }

  // The one true chat screen — the post-report Q&A thread + action plan.
  function renderQuestionsBody() {
    return (
      <div ref={questionsScrollRef} className="heal-scroll h-full overflow-y-auto pb-2">
        <div className="space-y-3">
          {messages.map((m) => (
            <div key={m.id} data-mid={m.id}>
              {m.kind === 'card' ? (
                <MessageBubble role="healy" kind="card" mood="default">
                  {renderCard(m.card)}
                </MessageBubble>
              ) : (
                <MessageBubble role={m.role} kind={m.kind} text={m.text} mood={m.mood} />
              )}
            </div>
          ))}
        </div>
      </div>
    )
  }

  function renderDoneBody() {
    const refer = cameraResult?.refer
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 px-2 text-center">
        <HealyAvatar mood={refer ? 'caring' : 'celebrating'} size={72} />
        <div className="rounded-3xl border border-heal-line bg-card p-6 shadow-soft">
          <p className="text-[17px] font-extrabold text-heal-ink">{refer ? 'Screening complete' : 'No referral needed'}</p>
          <p className="mt-2 text-[14px] leading-relaxed text-heal-muted">{stepPrompt()}</p>
        </div>
      </div>
    )
  }

  function renderStepBody(name) {
    switch (name) {
      case 'roster':
        return renderRosterBody()
      case 'profile':
        return renderProfileBody()
      case 'camera':
        return <CameraCapture onCapture={onCapture} />
      case 'cameraResult':
        return renderCameraResultBody()
      case 'device':
        return renderDeviceBody()
      case 'calibration':
        return renderCalibrationBody()
      case 'schedule':
        return renderScheduleBody()
      case 'booked':
        return renderBookedBody()
      case 'postReport':
        return renderLabBody()
      case 'questions':
        return renderQuestionsBody()
      case 'done':
        return renderDoneBody()
      default:
        return null
    }
  }

  // ── card renderer (questions thread only: loading + actionPlan) ────────────
  function renderCard(card) {
    if (card.type === 'actionPlan') return <ActionPlanCard {...card.props} />
    if (card.type === 'loading') {
      return (
        <div className="animate-rise flex w-full items-center gap-3 rounded-3xl border border-heal-line bg-card px-5 py-4 shadow-soft">
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-heal-green border-t-transparent" />
          <span className="text-[13px] font-semibold text-heal-ink">{card.label || 'Pearl is thinking…'}</span>
        </div>
      )
    }
    return null
  }

  // ── per-step FOOTER control (the primary / Continue affordance) ────────────
  function renderFooter() {
    if (busy) return null
    switch (phase) {
      case 'name':
        return <ChatTextInput placeholder="Resident's full name…" onSubmit={onNameText} />
      case 'age':
        return <ChatTextInput placeholder="Resident's age…" inputMode="numeric" onSubmit={onAgeText} />
      case 'sex':
        return <QuickReplies options={SEX_OPTIONS} onSelect={onSex} />
      case 'eth':
        return <ChatTextInput placeholder="e.g. Hong Kong, Vietnam, Nigeria…" onSubmit={onEthText} />
      case 'cameraResult':
        return (
          <QuickReplies
            options={[{ label: 'Continue with the finger-prick test', value: 'go' }]}
            onSelect={onContinueCamera}
          />
        )
      case 'questions':
        return <QuestionDock onAsk={onAskQuestion} onGenerate={onGenerateActionPlan} showGenerate={!planGenerated} />
      case 'done':
        return <QuickReplies options={[{ label: 'Start over', value: 'restart' }]} onSelect={restart} />
      // device / finalAnemic / schedule / booked / postReport carry their own
      // primary action inside the step body card — no separate footer control.
      default:
        return null
    }
  }

  const stage = stageFromPhase(phase)
  // Tap a header step to jump BACK to it (already-reached steps only — you can't
  // skip ahead). Each step returns to that stage's main interaction.
  const STAGE_PHASE = ['camera', 'device', 'schedule', 'done']
  function goToStage(i) {
    if (i > stage) return // not reached yet
    const target = STAGE_PHASE[i]
    if (target && target !== phase) {
      setBusy(false) // stop any in-flight typing so the target dock shows
      setPhase(target)
    }
  }
  const footer = renderFooter()
  // Camera + roster own the full screen with no footer chrome.
  const fullBleed = stepName === 'roster' || stepName === 'camera'

  return (
    <div className="heal-paper min-h-screen w-full sm:grid sm:place-items-center sm:p-6">
      <BackendStatus />
      {reportModal && <FullReportModal {...reportModal} onClose={() => setReportModal(null)} />}
      {recordResident && (
        <ResidentRecord
          resident={recordResident}
          onClose={() => setRecordResident(null)}
          onCheckAgain={() => {
            const r = recordResident
            setRecordResident(null)
            onSelectResident(r) // start the live screening flow for this resident
          }}
        />
      )}

      <div className="relative flex h-[100dvh] w-full max-w-[430px] flex-col overflow-hidden bg-paper sm:h-[min(900px,94vh)] sm:rounded-[2rem] sm:border sm:border-heal-line sm:shadow-lift">
        {/* Header — Healy as a small guide with a per-step line. */}
        <header className="z-10 border-b border-heal-line/60 bg-paper/80 px-4 pb-3 pt-4 backdrop-blur-md">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
            {/* Back — returns to the previous wizard screen. Hidden on the first
                screen (roster), where the history stack is empty. */}
            {histLen > 0 && (
              <button
                type="button"
                onClick={goBack}
                aria-label="Back"
                className="-ml-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-heal-muted
                           transition hover:bg-heal-mint hover:text-heal-greenDark active:scale-[0.94]"
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4">
                  <path d="M15 19l-7-7 7-7" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
            )}
            <div className="relative">
              <HealyAvatar mood="caring" size={40} />
              <span className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-paper bg-heal-green" />
            </div>
            <div className="min-w-0 leading-tight">
              <p className="text-[16px] font-extrabold tracking-tight text-heal-ink">
                <span className="text-heal-green">Pearl</span>
              </p>
              <p className="truncate text-[11px] font-semibold text-heal-muted">
                {phase === 'roster' ? 'Elder-care anemia screening' : stepPrompt()}
              </p>
            </div>
            {profile.name && phase !== 'roster' && (
              <div className="ml-auto flex items-center gap-2">
                <span className="max-w-[96px] truncate text-[12.5px] font-bold text-heal-ink">{profile.name}</span>
                <ResidentAvatar seed={profile.id} size={30} />
              </div>
            )}
          </div>
          {phase !== 'roster' && <Stepper stage={stage} onJump={goToStage} />}
        </header>

        {/* Horizontal pager — one full-width panel per step, slid by translateX. */}
        <main className="min-h-0 flex-1 overflow-hidden">
          <div
            className="flex h-full"
            style={{
              width: `${STEPS.length * 100}%`,
              transform: `translateX(-${(activeIndex * 100) / STEPS.length}%)`,
              transition: 'transform 320ms cubic-bezier(0.22,1,0.36,1)',
            }}
          >
            {STEPS.map((name, i) => {
              const active = i === activeIndex
              const live = liveIndex(i) // render body only when active or sliding away
              // The questions panel manages its own scroll; all others scroll the panel.
              const panelScroll = name !== 'questions'
              return (
                <section
                  key={name}
                  aria-hidden={!active}
                  className={`h-full shrink-0 ${panelScroll ? 'heal-scroll overflow-y-auto' : 'overflow-hidden'} ${
                    name === 'roster' || name === 'camera' ? '' : 'px-4 py-4'
                  }`}
                  style={{ width: `${100 / STEPS.length}%` }}
                >
                  {/* Camera fills its whole panel; roster fills with the picker. The
                      body is mounted only while the panel is live (active or sliding
                      away) so off-screen inputs/effects (camera stream, the booking
                      upload <input>) never run hidden. */}
                  {name === 'camera' ? (
                    <div className="h-full px-4 py-4">{live ? renderStepBody(name) : null}</div>
                  ) : live ? (
                    renderStepBody(name)
                  ) : null}
                </section>
              )
            })}
          </div>
        </main>

        {/* Per-step footer control (Continue / inputs). Hidden when a step's
            primary action lives inside its body, on full-bleed steps, or while busy. */}
        <footer
          className={
            fullBleed || !footer
              ? ''
              : 'sticky bottom-0 border-t border-heal-line/70 bg-paper/90 px-4 py-3 backdrop-blur'
          }
        >
          {!fullBleed && footer && <div className="min-h-[44px]">{footer}</div>}
        </footer>

        {/* Scanning overlay — contained inside the app frame (absolute), not the viewport. */}
        {scanFile && (
          <Suspense fallback={null}>
            <ScanningOverlay file={scanFile} />
          </Suspense>
        )}
      </div>
    </div>
  )
}

// The backend should return parsed { summary, detailed_summary, biomarkers }. If its
// own JSON parse of the model output fails, it sometimes hands us the ENTIRE model
// JSON back as one string in `summary` (occasionally fenced in ```json), with
// biomarkers empty — which would otherwise render as a raw JSON blob. Detect that and
// un-wrap it so the card shows the real summary + markers. No-op for well-formed data.
function unwrapLabReport(data) {
  if (!data || typeof data !== 'object') return data
  const s = data.summary
  const hasMarkers = Array.isArray(data.biomarkers) && data.biomarkers.length > 0
  if (typeof s !== 'string' || hasMarkers || !/["']\s*(summary|biomarkers)\s*["']\s*:/.test(s)) return data
  const parsed = parseJsonObject(s)
  if (parsed && (typeof parsed.summary === 'string' || Array.isArray(parsed.biomarkers))) {
    return { ...data, ...parsed }
  }
  return data
}

function parseJsonObject(str) {
  let t = String(str).trim()
  const fence = t.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
  if (fence) t = fence[1].trim()
  const first = t.indexOf('{')
  const last = t.lastIndexOf('}')
  if (first === -1 || last < first) return null
  try {
    return JSON.parse(t.slice(first, last + 1))
  } catch (e) {
    return null
  }
}

function stageFromPhase(phase) {
  // Steps: Camera · Finger-prick · Lab test · Result (onboarding maps to Camera).
  if (['boot', 'name', 'age', 'sex', 'eth', 'camera', 'cameraResult'].includes(phase)) return 0
  if (['device', 'calibrate'].includes(phase)) return 1
  if (['finalAnemic', 'schedule', 'booked'].includes(phase)) return 2
  return 3
}

function Stepper({ stage, onJump }) {
  const steps = ['Camera', 'Finger-prick', 'Lab test', 'Result']
  return (
    <div className="mt-3 grid grid-cols-4 gap-1.5">
      {steps.map((label, i) => {
        const reached = i <= stage // already-reached steps are tappable to go back
        return (
          <button
            key={label}
            type="button"
            onClick={() => reached && onJump?.(i)}
            disabled={!reached}
            aria-current={i === stage ? 'step' : undefined}
            aria-label={reached ? `Go back to ${label}` : label}
            className={`group flex flex-col gap-1.5 text-left ${reached ? 'cursor-pointer' : 'cursor-default'}`}
          >
            <div
              className={`h-1.5 rounded-full transition-colors duration-300 ${
                i <= stage ? 'bg-heal-green' : 'bg-heal-line'
              } ${reached ? 'group-hover:bg-heal-greenDark' : ''}`}
            />
            <span
              className={`text-[10px] font-semibold tracking-tight transition-colors duration-300 ${
                i <= stage ? 'text-heal-greenDark' : 'text-heal-muted/60'
              } ${reached ? 'group-hover:text-heal-ink' : ''}`}
            >
              {label}
            </span>
          </button>
        )
      })}
    </div>
  )
}

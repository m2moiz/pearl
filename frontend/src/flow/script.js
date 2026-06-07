// Healy's scripted conversation. Each builder returns an array of { text, mood }
// lines; App plays them with a typing animation and slots result cards in between.
// Lines are kept short and punchy for a fast live demo.
import { hb as fmtHb } from '../lib/format.js'

export const AGE_OPTIONS = [
  { label: 'Under 18', value: 16 },
  { label: '18–29', value: 24 },
  { label: '30–44', value: 37 },
  { label: '45–64', value: 54 },
  { label: '65+', value: 70 },
]

export const SEX_OPTIONS = [
  { label: 'Female', value: 'female' },
  { label: 'Male', value: 'male' },
]

export const ETH_OPTIONS = [
  { label: 'Southern Chinese', value: 'southern_chinese' },
  { label: 'Other East Asian', value: 'east_asian' },
  { label: 'South / SE Asian', value: 'south_asian' },
  { label: 'Other', value: 'other' },
]

const offsetText = (correction) => {
  const o = correction?.offset ?? 0
  return `${o >= 0 ? '+' : '−'}${Math.abs(o).toFixed(1)} g/dL`
}

export const lines = {
  greet: () => [
    { text: "Hi, I'm Pearl, your anemia screening assistant.", mood: 'caring' },
    { text: "Let's set up a new resident — about a minute, no needles. What's their full name?", mood: 'caring' },
  ],

  // Manual onboarding asks the resident's name first (frontend only — never sent to
  // /predict); the age question then greets them by name when we have it.
  askAge: (name) => [{ text: name ? `Thanks. How old is ${name}?` : 'How old is the resident?', mood: 'default' }],

  // Known resident picked from the roster — greet by name, then go straight to camera.
  greetResident: (name) => [
    { text: `Let's screen ${name} for anemia.`, mood: 'caring' },
    { text: 'A quick eye check — about a minute, no needles.', mood: 'caring' },
  ],

  askSex: () => [{ text: "And the resident's sex at birth?", mood: 'default' }],

  askEth: () => [{ text: "And the resident's background or origin? (Optional.)", mood: 'default' }],

  // Manual onboarding only — one short transition line. The detailed capture
  // guidance now lives as an auto-dismissing overlay on the camera view itself.
  cameraIntro: () => [{ text: 'Next, the camera step — line up the resident’s eye in the oval.', mood: 'curious' }],

  // Out-of-distribution image — ask for a clean retake.
  retake: (reason) => [
    { text: `I couldn't read that image clearly${reason ? ` — ${reason}` : ''}.`, mood: 'curious' },
    { text: "Let's retake it — line up the resident's lower eyelid in the oval, with steady light.", mood: 'curious' },
  ],

  // Camera verdict explanation. Framing is REFERRAL, not diagnosis: low/borderline
  // both mean "confirm with the device".
  cameraVerdict: (verdict, hb, band) => {
    const v = `~${hb.toFixed(1)} g/dL (±${band.toFixed(1)})`
    if (verdict === 'low')
      return [{ text: `${v} — this resident's estimate is on the low side. A screening flag, not a diagnosis — confirm with the device.`, mood: 'caring' }]
    if (verdict === 'borderline')
      return [{ text: `${v} — borderline for this resident. Not a diagnosis — confirm with the device to be sure.`, mood: 'caring' }]
    return [
      { text: `${v} — within the normal range for this resident, no referral needed.`, mood: 'thumbs' },
      { text: 'Routine screening helps catch anemia early.', mood: 'thumbs' },
    ]
  },

  deviceIntro: () => [
    { text: 'Now a finger-prick on the resident with the AllTest meter (about 15 seconds). Enter the number it shows.', mood: 'default' },
  ],

  calibrateIntro: () => [{ text: "Calibrating the camera to this resident's reading…", mood: 'default' }],

  calibrateBooking: (name) => {
    const who = name || 'this resident'
    return [
      { text: 'Calibrated — future eye checks will track this resident more accurately.', mood: 'default' },
      { text: `The screening referred ${who}, so the next step is a confirmatory blood test — not a diagnosis. A CBC + ferritin + thalassemia panel will pin down the cause.`, mood: 'caring' },
    ]
  },

  // ── lab booking + report flow ────────────────────────────────────────────
  scheduleIntro: (name) => {
    const whose = name ? `${name}'s` : "the resident's"
    return [
      { text: `Let's arrange ${whose} confirmatory blood test at Hong Kong Sanatorium & Hospital in Happy Valley, Hong Kong.`, mood: 'default' },
      { text: 'Pick a date and time for the visit.', mood: 'default' },
    ]
  },

  bookedIntro: (name) => {
    const whose = name ? `${name}'s` : "This resident's"
    return [{ text: `${whose} confirmatory blood test is booked.`, mood: 'thumbs' }]
  },

  bookedConfirm: (name) => {
    const whose = name ? `${name}'s` : "the resident's"
    return [
      { text: `When ${whose} results come back, upload the PDF here and I’ll talk you through it in plain language.`, mood: 'caring' },
    ]
  },

  bookingCancelled: (name) => {
    const who = name || 'the resident'
    return [
      { text: `I've cancelled that referral — you can rebook for ${who} whenever you need.`, mood: 'caring' },
    ]
  },

  reportError: (msg = '') => {
    const m = String(msg).toLowerCase()
    let line = "I couldn't read that report — please upload a clear PDF lab report and try again."
    if (m.includes('not configured') || m.includes('503'))
      line = "The report reader isn't switched on the server right now — please try again shortly."
    else if (m.includes('openai') || m.includes('502'))
      line = 'I had trouble analyzing that one — please try again in a moment.'
    else if (m.includes('pdf') || m.includes('400'))
      line = "That didn't look like a readable PDF lab report — please upload a clear PDF and try again."
    return [{ text: line, mood: 'caring' }]
  },

  // ── post-report: questions + action plan ─────────────────────────────────
  postReportPrompt: () => [
    { text: "Do you have any questions, or should I generate a personalized action plan from this resident's results?", mood: 'caring' },
  ],

  questionsIntro: () => [{ text: "Of course — ask me anything about this resident's results.", mood: 'caring' }],

  actionPlanError: (msg = '') => {
    const m = String(msg).toLowerCase()
    let line = "I couldn't put this resident's plan together just now — please try again in a moment."
    if (m.includes('not configured') || m.includes('503')) line = "I'm not able to build this resident's plan right now — please try again shortly."
    else if (m.includes('openai') || m.includes('502')) line = "I had trouble building this resident's plan just now — please try again in a moment."
    return [{ text: line, mood: 'caring' }]
  },

  questionError: (msg = '') => {
    const m = String(msg).toLowerCase()
    let line = "I couldn't answer that just now — please try asking again."
    if (m.includes('not configured') || m.includes('503')) line = "I'm not able to answer right now — please try again shortly."
    else if (m.includes('openai') || m.includes('502')) line = 'I had trouble reaching my reasoning just now — please try again in a moment.'
    return [{ text: line, mood: 'caring' }]
  },
}

# heal — Anemia Screening Demo · Architecture & Honesty Map

A precise breakdown: structure, and for every piece whether it is **real logic**,
**mock data**, or **cosmetic (for-show only)**. Use this when explaining the demo so
nothing gets over-claimed.

> **Status: HYBRID, API-driven.** Claude 1's real model is live and is the **single
> source of truth**. The frontend renders `verdict`/`refer` straight from the API and
> does **not** re-derive any threshold rule. A dev toggle can force a canned ending
> for stage safety. **Framing is REFERRAL, not diagnosis.**

---

## 1. Big picture

A single-page, chat-driven demo of heal's **non-invasive anemia screening** funnel —
a conversation with **Healy**. Camera screens → if referred, device confirms +
calibrates → book a confirmatory lab panel.

- **Live (default):** the camera result comes from **Claude 1's `random_forest`** on
  `localhost:8000`. The screen renders exactly what the API returns.
- **Forced (dev toggle = Anemic/Normal):** a canned result (same shape) for stage safety.
- Device reading, calibration, and the booking branch are real in every mode.

```
heal-anemia-frontend/
├── src/
│   ├── api/predict.js     # THE interface; reads verdict/refer from API, no local rules
│   ├── lib/analyze.js     # real pixel → a*/EI color features (displayed, illustrative)
│   ├── flow/script.js     # Healy's scripted lines
│   ├── components/        # chat UI, ResultCard (verdict zones), camera, DevToggle…
│   └── App.jsx            # chat state machine; refer drives the branch
├── backend/               # OUR old mock — SUPERSEDED (port 8000 is Claude 1's real API)
└── shared/mock_scenarios.json  # canned verdict/refer for forced scenarios + offline
```

---

## 2. The contract (single source of truth)

Live `/predict` response — the UI renders these directly:
```json
{ "Hb_estimate": 12.85, "verdict": "borderline", "refer": true, "flag": true,
  "confidence": 0.45, "hb_std": 1.23, "anemic_threshold": 12.0,
  "refer_margin": 1.0, "model": "random_forest" }
```
`predict.js` reads, **without re-deriving anything**:
- `Hb_estimate` ± `hb_std` → the hero number and its band;
- `verdict` (`low`/`borderline`/`clear`) → chip colour + label;
- `refer` (bool, `flag` is a back-compat alias) → the flow branch;
- `anemic_threshold` + `refer_margin` → the scale's zone boundaries.

`/calibrate` `{true_device_Hb, camera_Hb} → {mode, offset, scale, n}`. The frontend
calls it (local offset fallback if the backend is down), stores the object, and would
send it back as `person_calibration` on the next `/predict`.

There is **no local "Hb < threshold" logic** in the frontend anymore — this kills
drift between screen, API, and report.

---

## 3. The funnel, step by step — REAL / MOCK / COSMETIC

**1–3 · Profile** — quick replies; real inputs sent to the live model. → **REAL.**

**4 · Camera capture** — real `getUserMedia` + upload fallback. → **REAL.**

**5 · "Analyzing…"** — `analyze.js` computes **real** CIELab `a*` / `EI` from the
actual pixels. Caveats: the **ROI box is a fixed rectangle** (not a learned
detection), and these features are **displayed for illustration** — the live model
consumes the image itself, not these on-screen numbers. → **real math, illustrative
framing.**

**5 · Camera result** — mode-dependent:
- **Live (default):** real `verdict`/`refer`/`Hb_estimate ± hb_std` from Claude 1. →
  **REAL.** Footer badge: *live model*.
- **Forced:** canned `verdict`/`refer` from `shared/mock_scenarios.json` (Anemic =
  `low`/refer, Normal = `clear`/no-refer). → **MOCK (stage safety).** Badge: *demo mock*.
- **Verdict → chip/colour** (referral framing, not diagnosis):
  `low` → red "Low — confirm with device" · `borderline` → amber "Borderline — confirm
  with device" · `clear` → green "Looks normal".
- The scale shows **low (red) / borderline (amber) / clear (green)** zones from the
  API's `anemic_threshold` + `refer_margin`.

**Branch · `refer` (from the API):**
- `refer = true` (low/borderline) → device confirmation → calibration → **booking CTA**.
- `refer = false` (clear) → reassurance + monitoring, **no device, no booking**.

**6 · Device reading (AllTest)** — user **types the real Hb** (live: prefilled to the
camera estimate; forced: the scenario value). Editable. → **REAL input.**

**7 · Calibration** — backend `/calibrate` (real); the "Camera → +offset →
Calibrated" card visualizes it. → **REAL.**

**8 · Device-confirmed result + booking** — shows the device Hb with the verdict
**carried from the API** (no re-derivation), then the **CBC + ferritin + thalassemia
panel** booking CTA. Buttons push a confirmation only. → CTA is **COSMETIC**, the
verdict/number are **REAL**.

---

## 4. Summary table

| Piece | Status | Notes |
|---|---|---|
| Camera capture (`getUserMedia` + upload) | 🟢 Real | Real photo |
| a\*/EI/ROI color (`analyze.js`) | 🟢 Real math | From real pixels; displayed, illustrative |
| "Conjunctiva" ROI box | 🟡 Cosmetic | Fixed rectangle, not real detection |
| **Camera verdict/Hb — Live (default)** | 🟢 **Real** | Claude 1's model; rendered as-is; `live model` badge |
| **Camera verdict/Hb — Forced** | 🔴 Mock | Canned; `demo mock` badge; stage safety |
| Uncertainty band | 🟢 Real | API `hb_std` |
| Verdict chip + colour + zones | 🟢 Real | Straight from API (`verdict`, `threshold`, `refer_margin`) |
| Booking-vs-reassurance branch | 🟢 Real | Driven by API `refer` |
| Device reading (AllTest) | 🟢 Real | User types the true value |
| Calibration (`/calibrate`) | 🟢 Real | Backend offset; local fallback |
| Booking CTA buttons | 🟡 Cosmetic | No real booking |
| DevToggle (Live/Anemic/Normal) | 🟡 Demo aid | Live model vs forced ending |
| Healy avatar, typing, animations | 🟡 Cosmetic | Presentation only |

---

## 5. One-sentence honest summary

**The camera verdict, hemoglobin estimate, uncertainty band, and the
refer-vs-reassure branch all come straight from Claude 1's live model (the API is the
single source of truth — nothing is re-derived on the client); the device reading and
calibration are real; the only cosmetic items are the fixed ROI box, the illustrative
a\*/EI panel, and the (non-functional) booking buttons.**

---

## 6. Run

```bash
npm install
npm run dev            # http://localhost:5173
# Live model needs Claude 1's backend up on :8000. If down, the frontend falls back
# to the canned default automatically.
```

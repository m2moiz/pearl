# heal — Anemia Screening Demo Frontend (FRONTEND_PLAN.md)

A single-page, chat-driven demo of heal's non-invasive anemia screening funnel.
The entire UX is a conversation with **Healy**, heal's AI health agent.

Built for the EuroTech Hong Kong / CDTM hackathon. This is a **screening** demo, not a
diagnostic tool. Sibling to the ML backend at `~/Desktop/heal_anemia/` (Claude 1).

---

## Scope (one tab, one flow)

A chat state machine drives the 3-tier screening funnel:

1. **Greet** — Healy introduces what we'll do together (one line).
2. **Profile** — age, sex, ethnicity, asked conversationally with quick-reply buttons / simple inputs.
3. **Camera (Tier 1)** — capture lower-eyelid (palpebral) conjunctiva via `getUserMedia`,
   oval alignment guide + guidance text, image-upload fallback.
4. **Camera result** — `predict()` → estimated Hb **with an uncertainty band** + anemia flag,
   explained in plain language. (Camera estimate is the *only* mocked value today.)
5. **Device (Tier 2)** — Healy instructs an AllTest finger-prick reading (~15s); user **enters
   the real measured Hb**.
6. **Calibration + verification** — `fitPersonalCalibration(deviceHb, cameraEstimate)` →
   correction; `applyCalibration(...)` shows the camera is now calibrated to this person; the
   device value is the verification gate. **This step is real, not mocked.**
7. **Final result** — device-anchored Hb + final clinical flag (WHO thresholds by age/sex).
   If flagged low → CTA "Book a lab test" / "Order a home-test kit" (CBC + ferritin +
   thalassemia panel). If not → reassure + suggest continued monitoring. Healy summarizes.

Out of scope: routing/tabs, auth, localStorage/persistence, real ML, multi-page.

---

## Architecture

```
heal-anemia-frontend/
  FRONTEND_PLAN.md
  shared/
    mock_scenarios.json        # SINGLE SOURCE OF TRUTH for camera-tier canned outputs
  backend/                     # thin FastAPI stub (mock today, real predict() later)
    main.py                    # /predict, /calibrate ; ONE import line to swap mock->real
    mock_predict.py            # reads ../shared/mock_scenarios.json ; real calibration math
    pyproject.toml / requirements.txt
  src/
    api/
      predict.js               # THE interface module: predict / fitPersonalCalibration / applyCalibration
    flow/
      script.js                # Healy's scripted lines + step definitions
      machine.js               # step order + transitions
    components/
      ChatWindow.jsx
      MessageBubble.jsx
      HealyAvatar.jsx          # loads src/assets/healy/*; green-circle fallback
      QuickReplies.jsx
      TypingDots.jsx
      CameraCapture.jsx        # getUserMedia + oval guide + upload fallback
      DeviceEntry.jsx
      ResultCard.jsx           # Hb value + uncertainty band visualization
      DevToggle.jsx            # discreet anemic<->normal scenario switch
    lib/
      clinical.js              # WHO anemia thresholds by age/sex (REAL)
      format.js
    assets/healy/              # real Healy art copied from heal iOS app
    App.jsx                    # holds chat + profile state, runs the machine
    main.jsx, index.css
  index.html, tailwind.config.js, vite.config.js, package.json
```

### The interface (mirrors Claude 1 exactly)
`predict(image, age, sex, ethnicity, opts={})` → `{ Hb_estimate, flag, confidence }`
- `opts` = `{ card_bbox, person_calibration, __scenario }`. `__scenario` is mock-only (dev toggle);
  the real model ignores it.
- Python signature it mirrors:
  `predict(image, age, sex, ethnicity, *, card_bbox=None, person_calibration=None)`.
`fitPersonalCalibration(trueDeviceHb, cameraEstimate)` → `correction` **(real)**
`applyCalibration(cameraEstimate, correction)` → `calibratedHb` **(real)**

### What is real vs mocked today
| Tier | Today | When Claude 1 ships |
|------|-------|---------------------|
| Camera estimate | **Mocked** from `shared/mock_scenarios.json` | Real `predict()` |
| Device entry | **Real** (user types AllTest Hb) | unchanged |
| Calibration | **Real** (single-point offset) | unchanged / upgraded |
| Final clinical flag | **Real** (WHO thresholds on device Hb) | unchanged |

### No-drift guarantee
The FastAPI mock and the JS fallback both read **the same** `shared/mock_scenarios.json`.
There is exactly one definition of the canned outputs, so the two paths cannot diverge.

### Swap mock → real (one line)
In `backend/main.py`:
```python
from mock_predict import predict as _predict           # MOCK (today)
# from heal_anemia.inference import predict as _predict # REAL (when Claude 1 ships)
```
Frontend code does not change. JS fallback remains as an offline safety net.

### Robustness
- `predict.js` tries the FastAPI backend; on any failure it uses the identical in-browser mock,
  so a single `npm run dev` always demos end to end.
- `HealyAvatar` falls back to a green circle if art is missing.
- Camera falls back to file upload if `getUserMedia` is blocked.

---

## Mock scenarios (`shared/mock_scenarios.json`)
- `anemic` (default): `Hb_estimate 10.8`, band `±1.3`, `flag "anemic"`, `confidence 0.62`.
- `normal`: `Hb_estimate 13.9`, band `±1.1`, `flag "not_anemic"`, `confidence 0.79`.
Dev toggle flips the active scenario and prefills the device field to a coherent value
(`anemic → 11.3`, `normal → 14.2`) — still editable, so the reading stays real.

---

## Design language
- Font **Manrope**. Background warm paper `#F5F3EF`; cards `#FBFAF7`. Primary green `#2DB66E`.
  Ink `#16241D`; muted `#6B7568`. Rounded cards, generous spacing, subtle reveal motion.
  Clinical-but-friendly, not generic-AI.
- Healy art mapped to conversation states (caring / curious / celebrating / thumbs-up).

---

## Stack & run
- Frontend: React 18 + Vite 5 + Tailwind 3.4. `npm run dev` (port 5173).
- Backend: FastAPI + uvicorn via `uv` venv. `uvicorn main:app --reload --port 8000`.
- Frontend reads `VITE_PREDICT_API` (default `http://localhost:8000`); falls back to JS mock if down.

## Build order
1. Scaffold Vite + Tailwind + heal tokens; FastAPI stub + shared scenarios. ✅ skeleton gate.
2. Chat shell + 7-step machine wired to mocked `predict()` / real calibration.
3. Camera + device + result cards.
4. **Show running skeleton — confirm flow.**  ← checkpoint before visual polish
5. Visual polish to production grade.

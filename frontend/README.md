# heal — anemia screening demo

A single-page, chat-driven demo of heal's non-invasive anemia screening funnel.
The whole UX is a conversation with **Healy**. See `FRONTEND_PLAN.md` for the design.

## Quick start

```bash
npm install
npm run dev          # http://localhost:5173
```

That's all you need — the camera estimate is mocked in-browser, and the device
reading + calibration are real. For the full predict.js → FastAPI path:

```bash
# in a second terminal
cd backend
uv venv && source .venv/bin/activate
uv pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

## How it maps to the real system

- `src/api/predict.js` is the **only** thing that talks to "the model". It mirrors
  the backend's signature exactly and falls back to an in-browser mock if the backend
  is down.
- `shared/mock_scenarios.json` is the **single source of truth** for the mocked
  camera estimate — read by both the FastAPI mock and the JS fallback.
- Swapping to the real model is **one import line** in `backend/main.py`. The
  frontend does not change; the camera tier just becomes real.

## On-stage demo control

A discreet dot (bottom-left) flips the mocked camera scenario between the **anemic**
(booking-CTA) and **normal** (reassurance) endings live. It only affects the mocked
camera estimate — device entry, calibration, and the final flag stay real.

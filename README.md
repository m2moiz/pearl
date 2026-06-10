<img width="280" height="210" alt="image" src="https://github.com/user-attachments/assets/0cd8616f-20f2-4ba9-a792-7eddd4551ced" />

[![1st Place Overall](https://img.shields.io/badge/🏆%201st%20Place-Overall-FFD700?style=for-the-badge&labelColor=111111)](#)
[![1st HealthTech Track](https://img.shields.io/badge/🥇%201st-HealthTech%20Track-2DB66E?style=for-the-badge&labelColor=111111)](#)
[![Prize — Hong Kong](https://img.shields.io/badge/✈️%20Prize-Trip%20to%20Hong%20Kong-E8175D?style=for-the-badge&labelColor=111111)](#)

> ## 🏆 Hackathon Winner
> **🥇 1st Place — Overall** &nbsp;·&nbsp; **🥇 1st — HealthTech Track** &nbsp;·&nbsp; **✈️ Prize: a trip to Hong Kong**

**A blood test that doesn't draw blood.**

Pearl estimates hemoglobin from a phone or laptop photo of the inner eyelid — the pale conjunctiva a clinician already checks by hand — and tells a caregiver one thing: is this person worth a real blood test. The whole screen takes about thirty seconds. No needle and no lab. It is a screening tool, not a diagnosis, and it is careful about saying so.

<!-- Frontend -->
![React](https://img.shields.io/badge/React-18-149eca?style=flat-square&logo=react&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-5-646cff?style=flat-square&logo=vite&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind-3-38bdf8?style=flat-square&logo=tailwindcss&logoColor=white)
![JavaScript](https://img.shields.io/badge/JavaScript-ES_Modules-f7df1e?style=flat-square&logo=javascript&logoColor=black)
![Vitest](https://img.shields.io/badge/Node-18+-339933?style=flat-square&logo=nodedotjs&logoColor=white)
<br/>
<!-- In-browser ML / CV -->
![MediaPipe](https://img.shields.io/badge/MediaPipe-FaceLandmarker-0097a7?style=flat-square&logo=google&logoColor=white)
![ONNX Runtime Web](https://img.shields.io/badge/ONNX_Runtime-Web-005ce6?style=flat-square&logo=onnx&logoColor=white)
![Hugging Face](https://img.shields.io/badge/Hugging_Face-Model_Hub-FFD21E?style=flat-square&logo=huggingface&logoColor=black)
![WebAssembly](https://img.shields.io/badge/WebAssembly-SIMD-654ff0?style=flat-square&logo=webassembly&logoColor=white)
<br/>
<!-- Backend / API -->
![Python](https://img.shields.io/badge/Python-3.11–3.12-3776ab?style=flat-square&logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-async-009688?style=flat-square&logo=fastapi&logoColor=white)
![Uvicorn](https://img.shields.io/badge/Uvicorn-ASGI-2f9d58?style=flat-square&logo=gunicorn&logoColor=white)
![Pydantic](https://img.shields.io/badge/Pydantic-v2-e92063?style=flat-square&logo=pydantic&logoColor=white)
![uv](https://img.shields.io/badge/uv-Astral-de5fe9?style=flat-square&logo=astral&logoColor=white)
<br/>
<!-- ML / data -->
![scikit-learn](https://img.shields.io/badge/scikit--learn-RandomForest-f7931e?style=flat-square&logo=scikitlearn&logoColor=white)
![NumPy](https://img.shields.io/badge/NumPy-013243?style=flat-square&logo=numpy&logoColor=white)
![SciPy](https://img.shields.io/badge/SciPy-8caae6?style=flat-square&logo=scipy&logoColor=white)
![pandas](https://img.shields.io/badge/pandas-150458?style=flat-square&logo=pandas&logoColor=white)
![OpenCV](https://img.shields.io/badge/OpenCV-5c3ee8?style=flat-square&logo=opencv&logoColor=white)
![scikit-image](https://img.shields.io/badge/scikit--image-ff7a59?style=flat-square)
![PyTorch](https://img.shields.io/badge/PyTorch-ResNet50_arm-ee4c2c?style=flat-square&logo=pytorch&logoColor=white)
<br/>
<!-- Assistive LLM + tooling -->
![OpenAI](https://img.shields.io/badge/OpenAI-Responses_API-412991?style=flat-square&logo=openai&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-Compose-2496ed?style=flat-square&logo=docker&logoColor=white)
![pytest](https://img.shields.io/badge/pytest-8-0a9edc?style=flat-square&logo=pytest&logoColor=white)
![jsPDF](https://img.shields.io/badge/jsPDF-report-f08705?style=flat-square)

---

## 🏥 Built at a hackathon

> **Team Pearl** · [EuroTech × HKTE Hackathon](https://www.hkengage.gov.hk/en/events/eurotech-x-hkte-hackathon) — Hong Kong Talent Engage × the EuroTech Federation · Munich, **June 6–7, 2026** · **1st Place Overall** and **1st in the HealthTech track** (~1,200 applicants, ~250 finalists, 16 winners), with a prize trip to Hong Kong.

The brief was elder care. Pearl is aimed at nursing-home and home-care staff — the people who look after a lot of older adults and can't justify a finger-prick at every bedside. The thing they can do is point a camera at someone's eye.

---

## The links

| | |
|---|---|
| 💻 Repo | [github.com/m2moiz/pearl](https://github.com/m2moiz/pearl) |
| 🏆 Result | **1st Place — Overall & HealthTech Track** · prize: a trip to Hong Kong |
| 🩺 Run it | Docker quick start below — frontend on `:5173`, API on `:8000` |
| 🎬 Demo video | _add at submission_ |
| 🩺 Run it | Live link above, or the Docker quick start below (frontend on `:5173`, API on `:8000`) |

**Deployed for the hackathon** on **Vercel** (the React SPA) and **Google Cloud Run** (the FastAPI + scikit-learn screening API) — the public demo has been taken down after the event, so **run it yourself** with the Docker quick start below. It's a webcam + camera-permission app, so the live experience needs a real face in good light — point the camera at the inside of a lower eyelid. The frontend also ships a dev toggle that forces a canned result, so you can walk the whole flow end to end without a willing eyeball.

---

## The problem

Anemia is one of the most common conditions on earth and one of the easiest to miss. Almost two billion people have it — roughly a quarter of everyone alive — and it lands hardest on older adults, where it rarely announces itself — it surfaces as fatigue, more falls, slower recovery, the hospital stay that didn't have to happen.

Confirming it means a blood draw and a lab CBC. Cheap in a hospital, awkward at a care-home bedside or a rural clinic. So a lot of treatable iron-deficiency anemia in elderly people simply never gets looked for.

Clinicians already have a zero-instrument proxy for it: pull down the lower eyelid and look at the conjunctiva. Pale means probably anemic. It's in the textbooks, it works — and it's a judgment call. Two nurses look at the same lid and disagree on the borderline cases, which are exactly the ones that matter.

Pearl turns that eyeball check into a number. A caregiver points a camera, the app reads the redness inside the lid, a model trained on real patients maps that color to a hemoglobin estimate, and the screen says one of three things: **clear**, **borderline**, or **refer**. The gut-feel that used to live in a clinician's experience now has units (g/dL) and an honest uncertainty band around it.

It does not tell anyone they have anemia. It decides who's worth a real blood test. That distinction is the whole design.

---

## What it does

1. **Open Pearl, pick a resident.** The home screen is a care-home roster — name, room, last screened, current flag.
2. **Camera step.** A Face-ID-style scan ring (MediaPipe FaceLandmarker) locks onto the eye and walks the caregiver through framing. A live **lighting meter** sits above the frame and reads the feed in real time — too dark or too much glare both wreck the color, so it goes green only when the light is actually usable. The caregiver pulls the lower lid; the app auto-proposes a box around the pink rim, and they nudge it if it's off.
3. **Predict.** The captured photo, the ROI box, and basic context (age, sex, ethnicity) go to `POST /predict`.
4. **The model reads the color.** The backend pulls color features from inside the box — LAB `a*`, an erythema index, HSV — and runs a random forest. Out comes an Hb estimate in g/dL, a confidence interval, a verdict (`low` / `borderline` / `clear`), and a `refer` flag.
5. **The result card shows that number, as-is.** The frontend renders the verdict and band straight from the API. It has no hemoglobin threshold of its own anywhere, on purpose (see [One source of truth](#one-source-of-truth)).
6. **If Pearl says refer, it does something about it.** It offers a quick per-person calibration against a single real device reading, then books a confirmatory lab panel. A `clear` result ends the flow.

Three extra features sit alongside the model and never touch the Hb path:

- Drop in a real lab-report PDF and an LLM reads it back in plain language for the caregiver.
- Generate a one-month elder-care action plan. It pulls the local cafeteria (Mensa) menu and frames the iron signal as actual meals to put on the tray that week, not a generic "eat more spinach."
- Ask a free-text health question and get a grounded answer.

---

## What we cared about in the build

### Color, not vibes

The estimate comes from interpretable color features, not a black box. `a*`/erythema/HSV summaries over the conjunctiva ROI feed a random forest — which means you can see why it said what it said, it survives a different camera, and it can be calibrated to a person. The model is selected and reported with a **cross-source experiment** (train on one population's data, test on another, Bland-Altman the residuals), because a model that only works on the faces it was trained on is useless in a care home in a different city. There's an optional frozen-ResNet50 arm too, kept around as a comparison baseline, not the thing that ships.

<a id="one-source-of-truth"></a>

### One source of truth

The `/predict` response is the only authority on the result. The frontend reads `Hb_estimate ± hb_std`, `verdict`, and `refer` and renders them — it never re-derives "is Hb below the threshold" on its own. That sounds pedantic until you've watched a screen, an API, and a generated PDF disagree about whether to refer the same patient because each one had its own copy of the rule. Here there's one copy, server-side.

```json
{ "Hb_estimate": 12.85, "verdict": "borderline", "refer": true,
  "confidence": 0.45, "hb_std": 1.23, "anemic_threshold": 12.0, "model": "random_forest" }
```

### A human stays in the loop

Auto-detection **proposes** the conjunctiva box; the caregiver confirms or drags it before anything is sent. Nothing auto-submits a screen. For a medical tool that's not a nicety — a wrong box quietly produces a wrong-but-confident number, so the box is always a human's to approve.

### Referral, not diagnosis

Every surface frames the output as "go get this checked," never "you have anemia." The honest version of what this is: a triage filter that's cheaper than the test it points you toward. [`HONESTY.md`](HONESTY.md) is a plain map of which parts are real model logic, which are mock, and which are cosmetic, so nobody on the team over-claims it in a demo.

---

## Architecture

Four cooperating subsystems: an in-browser capture client, a stateless screening API, an offline model-and-evaluation pipeline that feeds it, and an assistive LLM layer that deliberately sits *off* the hemoglobin path.

```mermaid
flowchart TB
    subgraph CLIENT["🖥️ In-browser capture · React + Vite"]
        direction TB
        CAM[Webcam stream] --> FM[MediaPipe FaceLandmarker<br/>478-point mesh · Face-ID scan]
        FM --> LM[Lighting-quality meter<br/>LAB luminance · EMA-smoothed]
        FM --> RVM[RobustVideoMatting<br/>onnxruntime-web · WASM EP<br/>model from Hugging Face Hub]
        RVM --> REVEAL[Background-blur reveal<br/>Safari-safe CSS compositing]
        LM --> ROI[Conjunctiva ROI detector<br/>LAB a* redness heuristic]
        REVEAL --> ROI
        ROI --> STILL[Human-approved still + ROI box]
    end

    subgraph API["⚙️ Screening API · FastAPI + Uvicorn"]
        direction TB
        PRED["POST /predict"] --> NORM[Illumination normalization]
        NORM --> FEAT[Feature extraction<br/>LAB a* · erythema index · HSV]
        FEAT --> RFR[Random-forest regressor<br/>Hb g/dL + std]
        FEAT --> RFC[Random-forest classifier<br/>anemic / not]
        RFR --> CAL[Per-person calibration<br/>offset + scale]
        RFC --> CAL
        CAL --> VERD[Verdict + refer flag<br/>single source of truth]
    end

    STILL -->|multipart POST| PRED
    VERD --> CARD[Result card<br/>renders verdict verbatim]
    CARD -->|refer| BOOK[Calibrate vs device → book lab]
    CARD --> PDFOUT[Printable report<br/>jsPDF + html2canvas]

    subgraph OFFLINE["🧪 Model & evaluation · offline pipeline"]
        direction LR
        DATA[(Eyes-defy-anemia<br/>CP-AnemiC · Munich)] --> MAN[Manifest]
        MAN --> FB[Feature build]
        FB --> EXP[Cross-source experiment<br/>Bland-Altman residuals]
        EXP --> SEL[Model select → joblib]
        FB -. optional .-> CNN[ResNet50 frozen features<br/>+ ridge head · PyTorch]
    end
    SEL -. serves .-> RFR
    SEL -. serves .-> RFC

    subgraph LLM["🤖 Assistive layer · OpenAI · off the Hb path"]
        direction TB
        LAB[Lab-report read-back<br/>Responses API · base64 PDF]
        PLAN[Elder-care action plan<br/>+ live Mensa-menu grounding]
        QA[Health Q&A]
    end
    CARD -. optional .-> LAB
    CARD -. optional .-> PLAN
    CARD -. optional .-> QA
```

### Tech stack

| Layer | Stack |
|---|---|
| **Capture & tracking (browser)** | [MediaPipe Tasks-Vision](https://ai.google.dev/edge/mediapipe) FaceLandmarker — 478-point mesh, Face-ID-style scan — plus a custom EMA-smoothed lighting-quality meter |
| **In-browser inference** | [onnxruntime-web](https://onnxruntime.ai/) (WASM execution provider) running [RobustVideoMatting](https://github.com/PeterL1n/RobustVideoMatting); model pulled from the [Hugging Face Hub](https://huggingface.co/eafish/web-onnx); WebAssembly SIMD |
| **Conjunctiva detection** | hand-written LAB `a*` redness segmenter with a face-mesh-gated ROI search (so it can't latch onto lips/nostrils) |
| **Frontend** | [React 18](https://react.dev), [Vite 5](https://vite.dev), [Tailwind 3](https://tailwindcss.com), ES modules; jsPDF + html2canvas + pdf.js for the printable screening report |
| **API** | [FastAPI](https://fastapi.tiangolo.com) + Uvicorn (async), Pydantic v2, Python 3.11–3.12, managed with [`uv`](https://github.com/astral-sh/uv) |
| **Classical ML** | [scikit-learn](https://scikit-learn.org) random forest (regressor **and** classifier) over engineered color features; NumPy / SciPy / pandas; scikit-image + OpenCV for image ops; joblib persistence |
| **Deep-learning arm (optional)** | [PyTorch](https://pytorch.org) + torchvision — a frozen ResNet50 (2048-d) feature extractor with a ridge head, run under the same protocol as a baseline comparison |
| **Calibration & evaluation** | per-person offset/scale calibration; a cross-source generalization experiment with Bland-Altman residual analysis; Matplotlib report figures |
| **Model & data hosting** | [Hugging Face Hub](https://huggingface.co/eafish/web-onnx) (matting model); [Eyes-defy-anemia](https://www.kaggle.com/datasets/harsemoz/eyes-defy-anemia), CP-AnemiC, and a Munich set for cross-source training/eval |
| **Assistive LLM** | [OpenAI](https://platform.openai.com) Responses API — lab-report read-back (base64 PDF input), elder-care action plan with live menu grounding, health Q&A — additive, never in the hemoglobin path |
| **Packaging** | [Docker](https://www.docker.com) + Compose v2 — a production-style stack (nginx-served SPA + FastAPI/scikit-learn API) and a hot-reload dev override |
| **Tooling** | uv, pytest, Node 18+, and a headless-Chrome capture harness used to verify the camera UI frame-by-frame |

---

## Quick start

### Run with Docker (recommended)

Docker is the supported path. One command brings up the whole stack — the React SPA (served by nginx) and the FastAPI + scikit-learn screening API.

**Prerequisites**

- Docker Desktop, or Docker Engine + Compose v2 (v2.24+ — the dev override uses the `!reset` tag).
- The trained model at `backend/models/engineered_hb_model.joblib`. It's gitignored, so a fresh clone won't have it — build it from the data pipeline (see [`backend/README.md`](backend/README.md)) or drop a prebuilt copy in. The backend image build **fails loudly** if it's missing.
- Network access at **build** time: the frontend image downloads ~50 MB of MediaPipe + matting model assets, and the build fails loudly if they don't arrive.

**Run it** — from the repo root:

```bash
docker compose up --build
```

When it's up:

- **Frontend:** http://localhost:5173
- **Backend / API:** http://localhost:8000 (health check at http://localhost:8000/health → `{"status":"ok","model":"..."}` once warm)

The browser talks to the API directly — no proxy. Open the frontend URL in a real browser, allow the camera, and reach the camera step: good light in, green meter, pull the lid.

**Optional OpenAI key.** Core screening works **without** a key — only the LLM extras (lab-report read-back, health Q&A, action plan) need one. The key is passed through from your host shell and is **never** baked into an image:

```bash
export OPENAI_API_KEY=sk-...     # optional — enables the assistive LLM features
docker compose up --build
```

**Dev mode (hot reload).** Layer the dev override on top of the base compose file for a bind-mounted Vite dev server + `uvicorn --reload`:

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up
```

Dev mode runs the Vite dev server, **not** nginx, so it doesn't exercise the production nginx/MIME/SPA-fallback config — validate that path via the prod `docker compose up`.

**Stop:**

```bash
docker compose down
```

> Ports are single-sourced from `.env` (`FRONTEND_PORT`, `BACKEND_PORT`); the defaults are `5173` and `8000`. See [`DOCKER.md`](DOCKER.md) for the full container reference, including a run-and-look build verification.

### Alternative: run locally without Docker

You need two terminals. The model and the camera both want to be local.

**Backend (API + model)**

```bash
cd backend
uv sync --extra api                 # FastAPI + the engineered-feature stack into .venv (Python 3.11)
cp .env.example .env                # add your own OPENAI_API_KEY for the LLM features (optional)
.venv/bin/python -m uvicorn api.server:app --host 127.0.0.1 --port 8000
```

> The trained model (`models/engineered_hb_model.joblib`) is gitignored. Build it from the data pipeline (`uv run scripts/build_manifest.py` → `build_features.py` → `run_experiments.py`) — see [`backend/README.md`](backend/README.md) for the full datasets-to-model recipe — or drop in a prebuilt one. The frontend's dev toggle lets you demo the flow without it.

**Frontend (camera app)**

```bash
cd frontend
npm install                         # postinstall self-hosts the MediaPipe + matting models
npm run dev                         # http://localhost:5173
```

Open the URL in a real browser, allow the camera, and reach the camera step. Good light in, green meter, pull the lid.

---

## Repo layout

```
pearl/
├── backend/
│   ├── api/                    # FastAPI: /predict /calibrate /health + LLM routes
│   │   ├── server.py           #   the endpoints + per-request logging
│   │   ├── lab_report.py       #   PDF → OpenAI Responses API read-back
│   │   └── action_plan.py      #   1-month elder-care plan (+ Mensa menu scrape)
│   ├── src/heal_anemia/
│   │   ├── features/           #   ROI handling, a*/EI + color feature extraction
│   │   ├── models/             #   ridge / random forest (regression + classification)
│   │   ├── calibration/        #   per-person offset / offset+scale correction
│   │   ├── eval/               #   metrics, Bland-Altman, cross-source experiment
│   │   └── inference/          #   predict(image, age, sex, ethnicity) -> {Hb, flag, confidence}
│   └── README.md               # the data → features → model → report pipeline
└── frontend/
    ├── src/
    │   ├── api/predict.js       # the contract; renders verdict/refer, derives no rules
    │   ├── components/          # camera capture, Face-ID scan, lighting meter, result card
    │   ├── lib/                 # faceMesh, conjunctiva detector, color analysis
    │   └── App.jsx              # the paged-wizard screening flow
    └── (real / mock / cosmetic honesty map → HONESTY.md at the repo root)
```

---

## API, briefly

| Endpoint | Does |
|---|---|
| `GET /health` | liveness |
| `POST /predict` | image + box + context → `{ Hb_estimate, verdict, refer, confidence, hb_std, … }` |
| `POST /calibrate` | `{ true_device_Hb, camera_Hb }` → a stored offset/scale for that person |
| `POST /analyze-lab-report` | a lab PDF → structured plain-language analysis (OpenAI) |
| `POST /generate-action-plan` | the model's signals + local menu → a one-month plan (OpenAI) |
| `POST /ask-health-question` | free-text question → grounded answer (OpenAI) |

It's demo-grade by design: no auth, CORS open to local origins (the SPA on `localhost` and `127.0.0.1`, any port), stateless calibration. The `OPENAI_API_KEY` is read from the server environment and never returned to the client.

---

## Honest limits

- It's a **screen**, not a test. The output is a referral decision, and the borderline band is where it earns its keep — and where it's least sure.
- Color screening is sensitive to lighting and to skin tone, which is why the lighting meter and the cross-source evaluation exist, and why the calibration step does. None of that makes it a diagnosis.
- The conjunctiva is a small, soft-edged region. A bad ROI biases the color and therefore the number, so the box is human-approved every time.
- The camera needs a secure context: `http://localhost` qualifies, but a raw LAN IP does not — use a tunnel for cross-device demos.

---

## Credits

Built on the Eyes-defy-anemia, CP-AnemiC, and Munich datasets (see `backend/README.md` for sources). Conjunctiva matting uses [RobustVideoMatting](https://github.com/PeterL1n/RobustVideoMatting); face tracking uses [MediaPipe](https://ai.google.dev/edge/mediapipe).

Licensing is TBD for the hackathon. <!-- TODO: add a LICENSE file and a badge once the team agrees on one -->

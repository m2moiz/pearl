# Running Pearl with Docker

Pearl is a local webcam app. These containers give you a reproducible
`docker compose up` for the real stack — the React SPA (nginx) and the FastAPI +
scikit-learn screening API — plus a hot-reload dev mode.

> Design + audit rationale: `docs/superpowers/specs/2026-06-07-containerize-pearl-design.md`.

## Prerequisites

- Docker Desktop / Engine with Compose **v2.24+** (the dev override uses `!reset`).
- The trained model at `backend/models/engineered_hb_model.joblib`. It is
  gitignored, so a fresh clone won't have it — build it via the data pipeline
  (see `backend/README.md`) or drop a prebuilt copy in. The backend image build
  **fails loudly** if it's missing.
- Network access at **build** time: the frontend image downloads ~50 MB of
  MediaPipe + RVM model assets. The build **fails loudly** if they don't arrive.

## Quick start (production-style)

```bash
cd pearl
cp .env.example .env                 # optional: change ports
export OPENAI_API_KEY=sk-...         # optional: enables the LLM features
docker compose up --build
```

Then open **http://localhost:5173** (use exactly this URL — see limitations).
The API is on http://localhost:8000.

- `GET http://localhost:8000/health` → `{"status":"ok","model":"..."}` once warm.
- The frontend talks to the API directly from your browser; no proxy.

Stop: `docker compose down`.

## Dev mode (hot reload)

```bash
cd pearl
docker compose -f docker-compose.yml -f docker-compose.dev.yml up
```

- Backend: `uvicorn --reload`, source bind-mounted (`./backend`).
- Frontend: Vite dev server on `:5173`, source bind-mounted; first start runs
  `npm ci` (slower) and re-downloads the public assets into a named volume.
- **Dev runs Vite, not nginx** — it does not exercise the production
  nginx/MIME/SPA-fallback config. Validate that via the prod `docker compose up`.

## Secrets

- `OPENAI_API_KEY` is injected only at **runtime** (compose `environment:`,
  forwarded from your shell). It is **never** baked into an image; `.dockerignore`
  excludes `.env`, and the backend build asserts no `.env` slipped in.
- The LLM features (lab read-back, action plan, Q&A) are optional; core screening
  works without a key.
- ⚠️ If a key was ever committed to this repo's history, **rotate it** before
  publishing any image.

## Known limitations

- **Use `http://localhost:5173` exactly.** The backend's CORS allows only that
  origin. Opening the app at `http://127.0.0.1:5173`, `[::1]`, or a remapped
  `FRONTEND_PORT` makes the browser send an origin CORS rejects — and the SPA
  then **silently falls back to canned demo predictions** instead of the real
  model. (To make this configurable, env-drive `allow_origins` in
  `backend/api/server.py` — a small source change, intentionally not made here.)
- **Camera** needs a secure context: `http://localhost` qualifies, but a LAN IP
  does not (pre-existing; use a tunnel for cross-device demos).
- The mock backend (`frontend/backend/`) is **not** containerized — the SPA's
  built-in dev toggle + offline fallback already cover the model-free demo.

## Verifying a build (run-and-look)

```bash
docker compose up -d --build
docker compose ps                                   # both healthy
curl -s localhost:8000/health                       # {"status":"ok",...}
docker compose exec backend python -c "import cv2,sklearn,joblib; from heal_anemia.inference import load_model; load_model(); print('imports+model OK')"
curl -sI localhost:5173/                            # 200 text/html
curl -sI localhost:5173/models/rvm_mobilenetv3_fp32.onnx   # 200, NOT text/html
docker compose down
```

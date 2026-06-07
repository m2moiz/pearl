# Design: Containerizing Pearl

**Date:** 2026-06-07
**Branch:** `feat/containerize` (off `origin/main`)
**Status:** Revised after adversarial audit (`.audit/20260607-053309/`). Approved scope; ready to implement.

> **Revision note (v2).** This spec was rewritten after a 5-reviewer adversarial
> audit (3 blind Claude lanes + 1 cross-family Codex lane + 1 Codex adversary).
> Changes from v1: **the mock backend is dropped from container scope**; four
> build/run blockers fixed (frontend `npm ci` order, backend `WORKDIR`,
> healthcheck tool, model path under non-editable installs); the silent
> asset-failure chain closed (soft-fail downloads + nginx SPA fallback masking);
> ports/CORS de-risked; and three factual errors in v1 corrected (`load_model`
> *is* `@lru_cache`d; asset downloads *soft-fail*; ort wasm is bundled to
> `dist/assets`, not `/ort`). Per-finding provenance lives in the audit dir.

---

## 1. Context & goal

Pearl is a non-invasive anemia screening app: a browser captures a photo of the
inner eyelid, a FastAPI backend extracts color features and runs a scikit-learn
random forest to estimate hemoglobin, and the UI renders a referral verdict.
Today it runs as two terminals (README "Quick start"): a Vite/React frontend on
`:5173` and a FastAPI/uv backend on `:8000`.

**Goal:** containerize the app so it comes up reproducibly with `docker compose
up`, plus a hot-reload developer mode — **without changing application source
code** (one small, optional source change for CORS is called out separately).

Pearl is a *local* webcam app (README: no public deploy). The container target
is **reproducible local execution**, not cloud hosting.

**Scope:** the **frontend** + the **real ML backend**. The mock backend
(`frontend/backend/`) is **out of scope** — the audit found it is
wire-incompatible with the current SPA (returns `{Hb_estimate, flag,
confidence}`; the SPA reads `verdict`/`refer`/`anemic_threshold`), and the SPA
already ships an in-browser canned fallback + dev toggle for the model-free demo,
so a mock *service* adds nothing but a port-clash and a maintenance liability.

## 2. Key facts that drive the design (corrected against the code)

1. **Frontend JS runs in the browser, not the container.** It calls
   `http://localhost:8000` → resolves to the host; the backend container
   publishes `8000`. (`frontend/src/api/predict.js:29`.)
2. **CORS allows exactly `http://localhost:5173`** (`backend/api/server.py:54`)
   plus a `*.trycloudflare.com` regex. Serving the SPA on host `:5173` satisfies
   it — **but only for that exact origin** (see §9 CORS caveat: `127.0.0.1:5173`
   or a remapped port is rejected and the SPA *silently* falls back to canned
   results).
3. **`getUserMedia` needs a secure context;** `http://localhost` qualifies
   (live-verified, MDN). Camera works at `http://localhost:5173`.
4. **The model `backend/models/engineered_hb_model.joblib` (5.4 MB) is on disk
   but gitignored;** a fresh clone / `git archive` does **not** contain it. Docker
   builds from the working tree, so it can be COPY'd in — but reproducibility
   depends on the file being present in the build context (see §5.1 + §10).
5. **`load_model()` is `@lru_cache(maxsize=2)`** (`predict.py:37`). The model
   loads once per process; `/health` is cheap after warmup. (v1 wrongly said "no
   caching"; the healthcheck cost concern does **not** exist.)
6. **Frontend asset provisioning *soft-fails*.** `npm`'s `postinstall`
   (`setup-mediapipe.mjs`, `setup-models.mjs`) downloads ~50 MB of MediaPipe +
   RVM assets, but on failure it **prints a warning and exits 0** (script
   comments confirm). A naive build can therefore produce a *silently incomplete*
   image — so the build must **assert the assets exist** (§5.2).
7. **`backend/.env` holds the OpenAI key** (and, per session memory, a *leaked*
   key — **rotate it before containerizing**). It must never enter an image; the
   key is injected only at runtime.

## 3. Decisions

| Decision | Choice |
|---|---|
| Topology | Prod base compose (nginx static + uvicorn) + dev override (hot reload) |
| Branch base | `origin/main` |
| Scope | Frontend + real backend. **Mock dropped.** |
| Model file | Baked into the backend image, with a build-time presence assertion |
| Ports/CORS | Single source of truth via a root `.env`; document `localhost:5173` as the only entry URL |

## 4. Architecture

Two services orchestrated by docker-compose, inside `pearl/`:

```
                         host browser
                              │
                http://localhost:${FRONTEND_PORT:-5173}   (SPA)
                       ┌──────▼───────┐
                       │  frontend    │ nginx:alpine, publishes ${FRONTEND_PORT}:80
                       └──────────────┘
                              ┊  browser JS → http://localhost:${BACKEND_PORT:-8000}
                       ┌──────▼───────┐
                       │  backend     │ uvicorn, publishes ${BACKEND_PORT}:8000
                       │              │ real sklearn model baked in
                       └──────────────┘
```

## 5. Component designs

### 5.1 `backend/Dockerfile` (real ML API)

Multi-stage with `uv`:

- **Builder** (`python:3.12-slim` + `uv` binary from `ghcr.io/astral-sh/uv`):
  `ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PROJECT_ENVIRONMENT=/opt/venv`.
  Copy `pyproject.toml`+`uv.lock`, `uv sync --frozen --no-install-project --extra
  api` (cached deps layer), copy the rest, `uv sync --frozen --extra api`.
  **Editable install (uv default) is REQUIRED — do NOT pass `--no-editable`.**
  Rationale: `DEFAULT_MODEL = parents[3]/"models"/…` (`predict.py:34`) resolves to
  `/app/models` only when `predict.py` lives at `/app/src/...`; `--no-editable`
  moves it into site-packages and breaks the model path. The venv lives at
  **`/opt/venv`** so the dev bind-mount of `./backend:/app` can't shadow it.
- **Runtime** (`python:3.12-slim`): `apt-get install --no-install-recommends
  libgomp1 libglib2.0-0` (the scientific-stack runtime libs; `opencv-python-headless`
  does **not** need the X11 `libsm6/libxrender1/libxext6` chain — that's the
  *non-headless* requirement; live-verified). **`WORKDIR /app`** (stages do NOT
  inherit WORKDIR — required or `uvicorn api.server:app` → `ModuleNotFoundError`).
  Copy `/opt/venv` and `/app` from the builder. `ENV PATH="/opt/venv/bin:$PATH"`.
  **Assert the model is present:** `RUN test -f /app/models/engineered_hb_model.joblib`
  (fail the build if the context lacked it). **Assert no secret leaked:**
  `RUN test ! -f /app/.env`. `EXPOSE 8000`.
- **Healthcheck (Python, NOT curl — slim has no curl/wget):**
  ```
  HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://localhost:8000/health',timeout=4).status==200 else 1)"
  ```
  `start-period` covers the cold first-load (model + scientific imports).
- `CMD ["uvicorn","api.server:app","--host","0.0.0.0","--port","8000"]`.

### 5.2 `frontend/Dockerfile` (React app)

Multi-stage:

- **Build** (`node:20-slim`): **copy the whole frontend source BEFORE `npm ci`**
  (not just `package*.json`). v1's "copy lockfile → `npm ci` → copy source" cache
  trick breaks here because `npm ci` runs `postinstall` → `node
  scripts/setup-*.mjs`, and `scripts/` wouldn't exist yet → `MODULE_NOT_FOUND` →
  build fails. (Acceptable alternative: `npm ci --ignore-scripts`, copy source,
  then run the setup scripts explicitly — but only if their failures are made
  hard, see next bullet.) Accept `ARG VITE_LOCAL_API_URL` / `VITE_API_BASE_URL`
  **and bridge each to `ENV` before `npm run build`** (`ARG` alone is invisible to
  Vite's `import.meta.env`). Run `npm run build`.
- **Assert the ML assets actually downloaded** (they soft-fail to exit 0):
  ```
  RUN test -f public/mediapipe/face_landmarker.task \
   && test -f public/models/rvm_mobilenetv3_fp32.onnx \
   && test -d public/mediapipe/wasm
  ```
  so an offline/transient-failure build fails loudly instead of shipping an
  incomplete SPA.
- **Runtime** (`nginx:alpine`): copy `dist/` → `/usr/share/nginx/html`, copy
  `nginx.conf`. `EXPOSE 80`. Publishes `${FRONTEND_PORT}:80`.

### 5.3 `frontend/nginx.conf`

- **Do NOT use a global SPA fallback for asset dirs.** A blanket
  `try_files $uri $uri/ /index.html` turns a *missing* `/models/*.onnx` or
  `/mediapipe/*.task` into `200 text/html`, which the ONNX/MediaPipe loaders then
  try to parse as model bytes (loaders use absolute paths: `rvmMatte.js:18`
  `/models/rvm_mobilenetv3_fp32.onnx`; `faceMesh.js:32` `/mediapipe/face_landmarker.task`;
  `segment.js:19` `/mediapipe/selfie_segmenter.tflite`). Use **`try_files $uri
  =404`** for `location /assets/`, `location /mediapipe/`, `location /models/`,
  and reserve the `index.html` fallback for navigation routes only.
- `.wasm` → `application/wasm` is already in nginx:alpine's `mime.types`
  (live-verified); no custom `types` block needed (adding a duplicate emits a
  warning). `.onnx`/`.tflite`/`.task` fetch fine as `application/octet-stream`.
- **No COOP/COEP:** RVM runs `numThreads=1` single-thread WASM SIMD
  (`rvmMatte.js:39`), which does not require cross-origin isolation (ORT docs,
  live-verified). Adding COEP would risk breaking asset loads.

## 6. Compose

### 6.1 `docker-compose.yml` (base, production-style)

Read `pearl/.env` (compose auto-loads it) as the single source of truth for ports:

- **`backend`:** `build: { context: ./backend }`,
  `ports: ["${BACKEND_PORT:-8000}:8000"]`,
  `environment: [OPENAI_API_KEY, OPENAI_MODEL, HEAL_DEV_LOG, HEAL_CALIB_DEVICE_WEIGHT]`
  (passed through from the host shell; all optional — **never** `env_file` the real
  `.env`), `restart: on-failure:3` (NOT `unless-stopped` — crashes stay visible on
  a local demo). The image's own `HEALTHCHECK` (§5.1) applies.
- **`frontend`:** `build: { context: ./frontend, args: [VITE_LOCAL_API_URL=http://localhost:${BACKEND_PORT:-8000}] }`,
  `ports: ["${FRONTEND_PORT:-5173}:80"]`, `restart: on-failure:3`.
  **No `depends_on`** (the SPA loads fine without the API warm; and a `depends_on`
  would have re-introduced ordering coupling for no benefit now that the mock is
  gone).

### 6.2 `docker-compose.dev.yml` (override, hot-reload)

Used via `docker compose -f docker-compose.yml -f docker-compose.dev.yml up`.

- **`backend`:** bind-mount `./backend:/app`; command
  `uvicorn api.server:app --host 0.0.0.0 --port 8000 --reload`. The `/opt/venv`
  venv survives the mount; the host's `models/` and `.env` (for `load_dotenv`) are
  visible.
- **`frontend`:** override to `image: node:20-slim` + `working_dir: /app`, bind-mount
  `./frontend:/app` + a **named volume** for `/app/node_modules` (keeps Linux-built
  deps isolated from the macOS host tree); command
  `sh -c "npm ci && npm run dev -- --host 0.0.0.0 --port 5173"`;
  `ports: ["${FRONTEND_PORT:-5173}:5173"]`. Use `npm ci` (reproducible) not
  `npm install`. **Note in DOCKER.md:** dev runs Vite, NOT nginx — validate the
  nginx/MIME/SPA-fallback path via the prod `docker compose up`, since dev never
  exercises it.

## 7. Ignore & env files

### 7.1 `backend/.dockerignore`
Exclude: `.env`, `*.env`, `.venv`, `__pycache__/`, `*.pyc`, `.pytest_cache/`,
`data/`, `data 2`, `report/`, `tests/`, `conftest.py`, `PLAN.md`, `PLAN 2.md`,
`.DS_Store`. **Keep:** `pyproject.toml`, `uv.lock`, `src/`, `api/`, `models/`,
`README.md` (hatchling needs the declared `readme`). (`.dockerignore` is
independent of `.gitignore`, so the gitignored `models/` is still copied. `data
2` is a dangling symlink Docker would skip anyway — excluded belt-and-suspenders.)

### 7.2 `frontend/.dockerignore`
Exclude: `node_modules/`, `dist/`, `.captures/`, `.env`, `*.log`, `.DS_Store`,
**`public/mediapipe/`, `public/models/`** (the ~50 MB gitignored assets — keep
them out of the build context so the build is deterministic and re-downloads them
in-container; §5.2 then asserts they arrived).

### 7.3 `backend/.env.example` (new — no secrets)
```
# OpenAI key for the OPTIONAL LLM features (lab read-back, action plan, Q&A).
# Core Hb screening (/predict, /calibrate, /health) works WITHOUT this.
OPENAI_API_KEY=
# Optional: OPENAI_MODEL=gpt-4o-mini  HEAL_DEV_LOG=1  HEAL_CALIB_DEVICE_WEIGHT=0.9
```

### 7.4 `pearl/.env.example` (new — ports, no secrets)
```
# Host ports compose publishes + the API origin baked into the SPA build.
FRONTEND_PORT=5173
BACKEND_PORT=8000
```
Copy to `pearl/.env` to override. **CORS caveat:** `server.py` hard-allows
`http://localhost:5173`; if you change `FRONTEND_PORT`, CORS will reject the new
origin unless you also make `allow_origins` env-driven (see §9).

## 8. Verification plan (run-and-look)

Pre-req: Docker daemon up (`docker info`). If down, build/run is explicitly
**unverified** and handed to the operator — not reported as passing.

1. `docker compose build` — both images build (frontend `npm ci`+asset asserts;
   backend `uv sync`+model/secret asserts).
2. `docker compose up -d`; `docker compose ps` — both healthy.
3. `curl -s localhost:8000/health` → `{"status":"ok","model":"..."}`.
4. **Backend imports:** `docker compose exec backend python -c "import cv2,sklearn,joblib; from heal_anemia.inference import load_model; load_model(); print('ok')"`
   (confirms the runtime libs are sufficient — the one thing the audit could not
   verify with the daemon down).
5. `curl -sI localhost:5173/` → 200 HTML; **assert the ML assets are served, not
   masked:** `curl -sI localhost:5173/mediapipe/face_landmarker.task` and
   `.../models/rvm_mobilenetv3_fp32.onnx` → **200 with a non-HTML content-type**
   (a `200 text/html` here means the SPA fallback is masking a missing asset — §5.3).
6. **Secret grep gate:** `docker run --rm <backend-image> sh -c 'find / -name .env 2>/dev/null; printenv | grep -i openai'` → empty.
7. `docker compose down`. Then smoke the dev override comes up.

## 9. CORS caveat (one optional source change)

The "zero source change" promise holds for the single URL `http://localhost:5173`.
`127.0.0.1:5173`, `[::1]:5173`, or any remapped `FRONTEND_PORT` produces an Origin
the backend rejects → the SPA **silently serves canned predictions** that look
live (`predict.js` catch → `localMockPredict`). Mitigation, in order of
preference:
1. **Document** `http://localhost:5173` as the only supported entry URL (zero
   source change). — default
2. **Optional follow-up (small source change):** make `server.py`'s
   `allow_origins` read a `CORS_ORIGINS` env var so `127.0.0.1` and a custom
   `FRONTEND_PORT` are configurable without code edits. Recommended if port
   overrides are expected.

## 10. Out of scope

Offline training pipeline (`backend/scripts/`); the top-level Dolt/beads tooling;
production HTTPS / public deploy / registry publishing; the PyTorch `dl` extra;
**the mock backend** (dropped — §1).

## 11. Risks & mitigations (post-audit)

| Risk | Mitigation |
|---|---|
| Leaked OpenAI key | Rotate the key (precondition); `.dockerignore` excludes `.env`; runtime-only injection; build-time `test ! -f /app/.env` guard; §8 secret grep. |
| Frontend build fails on `npm ci` order | Copy source before `npm ci` (§5.2). |
| Backend won't import/run | Explicit `WORKDIR /app`; editable install; Python healthcheck (§5.1); §8 step 4 confirms `cv2`/`sklearn`/model. |
| Silent incomplete frontend (soft-fail downloads + nginx masking) | Build-time asset asserts (§5.2) + `try_files =404` for asset dirs (§5.3) + §8 step 5. |
| Model not in a fresh clone / wrong model | Build-time `test -f models/...joblib`; document that the model must be in the context; optional SHA-256 pin / Git LFS if CI matters. |
| Port override breaks CORS silently | Root `.env` single source of truth + the §9 caveat + optional env-driven CORS. |
| opencv/sklearn runtime libs insufficient | `libgomp1`+`libglib2.0-0` (live-verified likely-sufficient); §8 step 4 confirms by importing in the built image. |

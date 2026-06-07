# HANDOFF — Build, Run & Verify the Pearl Docker Stack

A copy-pasteable runbook for the consolidated app. Two containers: the FastAPI +
scikit-learn screening API (`pearl-backend`) and the React/Vite SPA served by
nginx (`pearl-frontend`).

> For the *why* behind every choice (multi-stage builds, env pass-through, nginx
> SPA fallback), read **`DOCKER.md`**. This file is the do-it checklist; `DOCKER.md`
> is the reference.

All commands run from the repo root: `pearl/.worktrees/consolidate`.

---

## 1. Prerequisites

| Need | Why |
|---|---|
| **Docker + Compose v2.24+** | The dev override uses the `!reset` / `!override` tags (Compose ≥ 2.24). Check: `docker compose version`. |
| **Backend ML model** `backend/models/engineered_hb_model.joblib` | **Gitignored** — a fresh clone won't have it. Build it via the data pipeline (`backend/README.md`) or drop a prebuilt copy in. The backend image build **fails loudly** at the end if it's missing. |
| **Network at BUILD time** | The frontend image downloads ~50 MB of MediaPipe + RVM model assets *during the build*. See next section. |
| **`OPENAI_API_KEY` (optional)** | Enables the LLM features (lab read-back, action plan, Q&A). Core screening works **without** it. Pass it from your host shell only — never bake it in. |

### How the ML assets get into the frontend image

There is **no manual asset step** — it happens inside the build:

- The frontend `package.json` has a `postinstall` hook that runs both
  `scripts/setup-mediapipe.mjs` and `scripts/setup-models.mjs`.
- `frontend/Dockerfile` copies the whole source **before** `npm ci`, so when
  `npm ci` fires `postinstall`, those scripts are present and download the assets
  into `public/mediapipe/` and `public/models/`.
- The download scripts **soft-fail to exit 0** on a network error, so the build
  would otherwise succeed with assets missing. The Dockerfile guards against this
  with an explicit assert step that hard-fails the build if
  `public/mediapipe/face_landmarker.task`, `public/mediapipe/wasm/`, or
  `public/models/rvm_mobilenetv3_fp32.onnx` are absent.

Net: a successful frontend image build *guarantees* the assets are present. A
network outage at build time fails the build loudly rather than shipping a broken SPA.

---

## 2. Build + run

### Production-style (nginx-served SPA — this is the path to verify)

```bash
cp .env.example .env                 # optional: change ports
export OPENAI_API_KEY=sk-...         # optional: enables LLM features
docker compose up --build
```

Ports (single-sourced from `.env`, defaults shown):

| Service | Container | Host | URL |
|---|---|---|---|
| Frontend SPA (nginx) | `:80` | `${FRONTEND_PORT:-5173}` | **http://localhost:5173** |
| Backend API (uvicorn) | `:8000` | `${BACKEND_PORT:-8000}` | http://localhost:8000 |

> Open the SPA at **`http://localhost:5173` exactly** — the backend CORS allows
> only that origin. `127.0.0.1`, `[::1]`, or a remapped port → CORS rejects the
> call and the SPA **silently falls back to canned demo predictions** instead of
> the real model.

Stop: `docker compose down`.

### Dev mode (hot reload — does NOT exercise nginx)

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up
```

- Backend: `uvicorn --reload`, `./backend` bind-mounted.
- Frontend: **Vite dev server** on `:5173`, `./frontend` bind-mounted; first start
  runs `npm ci` (slow) and re-downloads public assets into a named volume.
- **Dev runs Vite, not nginx** — it does NOT exercise the production
  MIME/SPA-fallback config. Use the prod `docker compose up` to verify §3.4 and §3.5.

---

## 3. VERIFY-IT-WORKS checklist

Run against the **production** stack (`docker compose up -d --build`). Each check
lists the command and what a PASS looks like.

```bash
docker compose up -d --build
docker compose ps        # PASS: both services Up; backend shows (healthy)
```

### 3.1 Backend health returns ok + a model name

```bash
curl -s localhost:8000/health
```
**PASS:** `{"status":"ok","model":"<some-model-name>"}` — `model` is non-null/non-empty.
(The Dockerfile HEALTHCHECK hits this same endpoint; a `(healthy)` in `docker compose ps` is the same signal.)

### 3.2 The SPA loads

```bash
curl -sI localhost:5173/
```
**PASS:** `HTTP/1.1 200 OK` with `Content-Type: text/html`. Then open
**http://localhost:5173** in a browser and confirm the wizard UI renders.

### 3.3 A real `/predict` returns a model result

`/predict` accepts multipart (`image` file + `age`/`sex` fields) OR JSON
(`{image: <base64>, age, sex, ...}`). `age` and `sex` are **required**.

```bash
# multipart with any local JPEG/PNG:
curl -s -X POST localhost:8000/predict \
  -F "image=@/path/to/eye.jpg" -F "age=72" -F "sex=female"
```
**PASS:** `200` with a JSON body containing the model's Hb estimate and anemic
flag (e.g. `Hb`/`flag`/`confidence` fields), **not** a 4xx. A `400 prediction
failed: ...` means the image couldn't be decoded — try a real eye/face photo;
the endpoint is reachable either way. A connection refused = backend not up.

> No image handy? Confirm the model itself loads in-container:
> ```bash
> docker compose exec backend python -c "import cv2,sklearn,joblib; from heal_anemia.inference import load_model; load_model(); print('imports+model OK')"
> ```
> **PASS:** prints `imports+model OK`.

### 3.4 A MISSING asset hard-404s (nginx try_files, NOT index.html)

This is the critical nginx check — a blanket SPA fallback would return `200
text/html` for an absent model file, and the ONNX/MediaPipe loaders would parse
HTML as model bytes.

```bash
# real asset — should exist:
curl -sI localhost:5173/models/rvm_mobilenetv3_fp32.onnx
# bogus asset — must 404, must NOT be HTML:
curl -sI localhost:5173/models/does-not-exist.onnx
```
**PASS:**
- real asset → `200`, `Content-Type` is `application/octet-stream` (NOT `text/html`).
- bogus asset → `404 Not Found`. If a missing `/models/*`, `/mediapipe/*`, or
  `/assets/*` returns `200 text/html`, the nginx config regressed — **FAIL**.

### 3.5 No secret baked into the image

```bash
# .env must NOT be inside the image:
docker compose exec backend sh -c 'test ! -f /app/.env && echo "no .env in image: PASS"'
# the key, if set, must only be a runtime env var (not in any layer):
docker history pearl-backend:latest --no-trunc | grep -i -E 'OPENAI|sk-' || echo "no key in image layers: PASS"
```
**PASS:** both print their `PASS` line. (The backend build also asserts no `.env`
slipped past `.dockerignore` and fails the build if it did.)

```bash
docker compose down      # tidy up when done
```

---

## 4. Troubleshooting (gotchas already hit during containerization)

| Symptom | Cause | Fix |
|---|---|---|
| Backend crash-loops: `uvicorn: no such file or directory` / bad interpreter | uv downloaded its **own** managed CPython under `/root/.local`; the venv's python symlink points at a path not copied to the runtime stage. | Already handled: `UV_PYTHON_PREFERENCE=only-system` pins uv to the image's system `python3.11`. Don't remove it. |
| Backend `import`/`DEFAULT_MODEL` path errors | The uv install was made `--no-editable`, moving the package to site-packages so `parents[3] -> /app/models` no longer resolves. | Keep the **editable** install (uv default). Do NOT add `--no-editable`. |
| Backend crashes on startup with `float('')` / `ValueError: could not convert string to float` | An env var was injected as an **empty string**, defeating `float(os.environ.get(VAR, default))`. | Compose uses the **names-only** pass-through form (`- OPENAI_API_KEY`), which omits unset vars entirely instead of setting them to `""`. Don't switch to the `VAR=${VAR:-}` form. |
| `docker compose ... dev.yml up` fails: two services try to bind host `5173` | The dev override's port mapping merged with the base `5173:80` instead of replacing it. | Already handled by `ports: !override` in `docker-compose.dev.yml`. Requires Compose ≥ 2.24 for the tag. |
| Frontend build fails: `ERROR: required ML assets missing after npm ci` | The asset download (postinstall) soft-failed on a network error. | Ensure build-time network access and rebuild: `docker compose build --no-cache frontend`. |
| Backend build fails: `engineered_hb_model.joblib missing from build context` | The gitignored model isn't in `backend/models/`. | Build it via the data pipeline (`backend/README.md`) or drop a prebuilt copy in, then rebuild. |
| SPA shows suspiciously perfect/canned predictions | Wrong origin → CORS rejected → silent demo fallback. | Use **`http://localhost:5173` exactly** (not `127.0.0.1`/`[::1]`/remapped port). |

---

## 5. Camera caveat

The webcam scan needs **(a) a real webcam** and **(b) a secure browser context**.
`http://localhost:5173` qualifies as secure; a **LAN IP does not** — browsers
block `getUserMedia` over plain HTTP on a non-localhost origin. For a cross-device
or remote demo, front the app with HTTPS (a tunnel such as ngrok/Cloudflare
Tunnel, or a TLS reverse proxy). curl-only verification (§3) does not exercise the
camera; that requires a browser on a secure origin.

# syntax=docker/dockerfile:1
#
# Real Pearl screening API (FastAPI + scikit-learn), built with uv.
# Multi-stage: resolve+install into /opt/venv, then a slim runtime.
# See docs/superpowers/specs/2026-06-07-containerize-pearl-design.md §5.1.

# ── Builder ────────────────────────────────────────────────────────────────
# Base images pinned by digest for reproducible builds (tags float). Refresh with:
#   docker pull python:3.11-slim && docker image inspect python:3.11-slim --format '{{index .RepoDigests 0}}'
# python:3.11-slim = 3.11.15 ; uv = 0.11.19 (as pinned below).
FROM python:3.11-slim@sha256:a3ab0b966bc4e91546a033e22093cb840908979487a9fc0e6e38295747e49ac0 AS builder
COPY --from=ghcr.io/astral-sh/uv:latest@sha256:b46b03ddfcfbf8f547af7e9eaefdf8a39c8cebcba7c98858d3162bd28cf536f6 /uv /uvx /bin/

# Bytecode-compile for faster cold start; copy (not link) so the venv is
# self-contained across the cache mount; put the venv OUTSIDE /app so the dev
# bind-mount of ./backend:/app can't shadow it. UV_PYTHON_PREFERENCE=only-system
# forces uv to use the image's /usr/local/bin/python3.11 instead of downloading
# its OWN managed CPython under /root/.local — otherwise the venv's python is a
# symlink to a path that isn't copied to the runtime stage, and uvicorn's shebang
# can't exec ("no such file or directory" crash-loop).
ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_PREFERENCE=only-system \
    UV_PROJECT_ENVIRONMENT=/opt/venv
WORKDIR /app

# Cached dependency layer: lockfile only, project not yet installed.
# --locked (not --frozen): assert uv.lock matches pyproject.toml and FAIL the
# build on drift. --frozen installs the lock as-is without comparing it to
# pyproject, so a stale lock (e.g. a dep declared in pyproject but never locked)
# silently ships an image missing that dep instead of erroring here.
COPY pyproject.toml uv.lock ./
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --locked --no-install-project --extra api

# Project source. EDITABLE install (uv default) — do NOT add --no-editable:
# DEFAULT_MODEL resolves via parents[3] -> /app/models only for the editable
# layout; --no-editable would move the package into site-packages and break it.
COPY . .
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --locked --extra api

# ── Runtime ────────────────────────────────────────────────────────────────
FROM python:3.11-slim@sha256:a3ab0b966bc4e91546a033e22093cb840908979487a9fc0e6e38295747e49ac0 AS runtime

# Runtime shared libs for the scientific stack. opencv-python-headless does NOT
# need the X11 chain (libsm6/libxrender1/libxext6) — that is the non-headless
# build's requirement. libgomp1 = OpenMP for scikit-learn/scipy.
RUN apt-get update \
 && apt-get install -y --no-install-recommends libgomp1 libglib2.0-0 \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY --from=builder /opt/venv /opt/venv
COPY --from=builder /app /app
ENV PATH="/opt/venv/bin:$PATH"

# Fail the build loudly if the (gitignored) model was absent from the context,
# or if a secret slipped past .dockerignore.
RUN test -f /app/models/engineered_hb_model.joblib \
 || (echo "ERROR: backend/models/engineered_hb_model.joblib missing from build context" && exit 1)
RUN test ! -f /app/.env \
 || (echo "ERROR: .env leaked into the image — check backend/.dockerignore" && exit 1)

# Smoke-import the deps that are imported lazily behind try/except in the app
# (bs4 powers _parse_menu_html). A lazy import that's silently absent degrades a
# feature to a no-op at runtime instead of crashing — assert it loudly at build
# time so a future pyproject/uv.lock drift fails the build, not a live demo.
RUN python -c "import bs4, fitz, fastapi, sklearn, joblib" \
 || (echo "ERROR: a declared api dependency is missing from the image — uv.lock likely drifted from pyproject.toml" && exit 1)

EXPOSE 8000

# python:3.11-slim has no curl/wget — use the interpreter that is already here.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://localhost:8000/health',timeout=4).status==200 else 1)"

CMD ["uvicorn", "api.server:app", "--host", "0.0.0.0", "--port", "8000"]

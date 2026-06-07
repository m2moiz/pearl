# syntax=docker/dockerfile:1
#
# Pearl SPA (React + Vite), served as static files by nginx.
# See docs/superpowers/specs/2026-06-07-containerize-pearl-design.md §5.2-5.3.

# ── Build ──────────────────────────────────────────────────────────────────
# Base images pinned by digest for reproducible builds (node:20-slim = 20.20.2).
FROM node:20-slim@sha256:2cf067cfed83d5ea958367df9f966191a942351a2df77d6f0193e162b5febfc0 AS build
WORKDIR /app

# Copy the WHOLE source before `npm ci`: npm ci runs postinstall, which executes
# scripts/setup-mediapipe.mjs + scripts/setup-models.mjs — those files must
# already be present or the install fails with MODULE_NOT_FOUND.
COPY . .

# API origin baked into the bundle. ARG is invisible to Vite unless promoted to
# ENV before the build (Vite reads VITE_* from process.env).
ARG VITE_LOCAL_API_URL
ARG VITE_API_BASE_URL
ENV VITE_LOCAL_API_URL=${VITE_LOCAL_API_URL}
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL}

RUN npm ci

# The asset downloads (postinstall) soft-fail to exit 0 on a network error, so
# npm ci can succeed with the models absent. Assert they actually arrived, or the
# image would ship a silently broken SPA.
# selfie_segmenter.tflite drives the default background-blur reveal (segment.js) and
# is downloaded by the same soft-failing postinstall — assert it too, or a failed
# download ships a silently-broken feature. (hand_landmarker.task is intentionally
# NOT asserted: it's behind the default-OFF __pearlHandDetect flag and isn't fetched
# in the default flow, so requiring it would fail the build for a disabled feature.)
RUN test -f public/mediapipe/face_landmarker.task \
 && test -d public/mediapipe/wasm \
 && test -f public/mediapipe/selfie_segmenter.tflite \
 && test -f public/models/rvm_mobilenetv3_fp32.onnx \
 || (echo "ERROR: required ML assets missing after npm ci (download soft-failed; check network)" && exit 1)

RUN npm run build

# ── Runtime ────────────────────────────────────────────────────────────────
# nginx:alpine pinned by digest (= nginx 1.31.1).
FROM nginx:alpine@sha256:8b1e78743a03dbb2c95171cc58639fef29abc8816598e27fb910ed2e621e589a AS runtime
COPY --from=build /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80

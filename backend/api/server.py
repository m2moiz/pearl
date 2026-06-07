"""Minimal FastAPI service exposing the real Tier-1 predict() for the React frontend.

Demo only: no auth, localhost, CORS for the Vite dev server. Stateless calibration design —
POST /calibrate returns a correction object; the client stores it and passes it back as
`person_calibration` on POST /predict (no server-side session).

Run (port 8000, matches the frontend mock):
    ~/heal_anemia/.venv/bin/python -m uvicorn api.server:app --host 127.0.0.1 --port 8000
"""

from __future__ import annotations

import base64
import io
import json
import os
import sys
from datetime import datetime
from pathlib import Path

# Make the src-layout package importable regardless of editable-install state.
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

import numpy as np  # noqa: E402
from dotenv import load_dotenv  # noqa: E402
from fastapi import FastAPI, HTTPException, Request  # noqa: E402
from fastapi.middleware.cors import CORSMiddleware  # noqa: E402
from fastapi.responses import JSONResponse  # noqa: E402
from PIL import Image  # noqa: E402

# Load the backend .env (OPENAI_API_KEY, optional OPENAI_MODEL / HEAL_* overrides) BEFORE
# importing modules that read those at import time. The key stays server-side and is never
# returned to the client.
load_dotenv(Path(__file__).resolve().parents[1] / ".env")

from heal_anemia.calibration import DEFAULT_DEVICE_WEIGHT, blend_device_camera  # noqa: E402
from heal_anemia.inference import load_model, predict  # noqa: E402
from heal_anemia.inference.predict import _crop_bbox  # noqa: E402  (ROI description for dev logs)
from api.lab_report import (  # noqa: E402
    DEFAULT_OPENAI_MODEL,
    LabReportError,
    analyze_lab_pdf,
    answer_health_question,
)
from api.action_plan import fetch_mensa_menu, generate_action_plan  # noqa: E402

# Demo-UX: post-device value = blend of device + camera (NOT 100% device). Tune with
# HEAL_CALIB_DEVICE_WEIGHT, or per-request via the optional `device_weight` field.
def _env_float(name: str, default: float) -> float:
    """Parse a float env var, tolerating unset/blank/garbage values.

    A bare `docker run -e HEAL_CALIB_DEVICE_WEIGHT=` injects an EMPTY string, and
    float("") raises ValueError at import — crash-looping the container. Fall back
    to the default instead of crashing.
    """
    raw = os.environ.get(name, "").strip()
    if not raw:
        return default
    try:
        return float(raw)
    except ValueError:
        return default


CALIB_DEVICE_WEIGHT = _env_float("HEAL_CALIB_DEVICE_WEIGHT", DEFAULT_DEVICE_WEIGHT)

app = FastAPI(title="heal Tier-1 anemia screening API", version="0.1.0")
# CORS: a mismatched origin fails preflight and the SPA SILENTLY falls back to
# canned demo predictions (predict.js) — fake results on a medical-screening demo.
# The old allow_origins=["http://localhost:5173"] rejected http://127.0.0.1:5173 and
# any remapped FRONTEND_PORT (127.0.0.1 != localhost; the browser sends the exact
# page origin). Accept the whole localhost/127.0.0.1 family on ANY port via regex,
# and let prod override with an explicit comma-separated CORS_ALLOW_ORIGINS list.
_origins_env = os.environ.get("CORS_ALLOW_ORIGINS", "").strip()
_allow_origins = [o.strip() for o in _origins_env.split(",") if o.strip()]

app.add_middleware(
    CORSMiddleware,
    allow_origins=_allow_origins,  # explicit prod origins (CORS_ALLOW_ORIGINS); empty by default
    # localhost/127.0.0.1 on any port (dev + remapped FRONTEND_PORT) + HTTPS cloudflared tunnel.
    allow_origin_regex=r"http://(localhost|127\.0\.0\.1)(:\d+)?|https://.*\.trycloudflare\.com",
    allow_methods=["*"],
    allow_headers=["*"],
)  # allow_credentials defaults to False (no cookies)


# ── Dev logging ──────────────────────────────────────────────────────────────
# Verbose, human-readable per-request logging for demo prep. ON by default; turn
# OFF with HEAL_DEV_LOG=0. This is logging only — it never changes any computation.
DEV_LOG = os.environ.get("HEAL_DEV_LOG", "1").strip().lower() not in ("0", "false", "no", "off")
_RULE = "─" * 66


def _ts() -> str:
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def _p(line: str = "") -> None:
    if DEV_LOG:
        print(line, flush=True)


def _fmt(x, nd: int = 2) -> str:
    return f"{x:.{nd}f}" if isinstance(x, (int, float)) else str(x)


def _roi_desc(image, bbox) -> str:
    h, w = image.shape[:2]
    if not bbox:
        return f"full image {h}x{w} (no bbox)"
    rh, rw = _crop_bbox(image, list(bbox)).shape[:2]
    if (rh, rw) == (h, w):
        return f"full image {h}x{w}  (bbox {list(bbox)} degenerate/out-of-range -> fallback)"
    return f"bbox crop {rh}x{rw}  from {list(bbox)}"


def _log_predict(image, age, sex, eth, bbox, calib, result) -> None:
    if not DEV_LOG:
        return
    h, w = image.shape[:2]
    ch = image.shape[2] if image.ndim == 3 else 1
    calib_in = (f"offset={_fmt(calib.get('offset'))} scale={_fmt(calib.get('scale'))} (will apply)"
                if calib else "none")
    _p("\n" + _RULE)
    _p(f"[{_ts()}] POST /predict")
    _p(f"  request   : age={age}  sex={sex}  ethnicity={eth or '-'}")
    _p(f"  image     : received {h}x{w} (HxW), {ch}ch")
    _p(f"  bbox      : {list(bbox) if bbox else 'none'}")
    _p(f"  calib in  : {calib_in}")
    _p(f"  ROI used  : {_roi_desc(image, bbox)}")
    if result.get("verdict") == "invalid":
        _p(f"  gate      : INVALID -> retake  (feature '{result.get('gate_feature')}' outside training bounds)")
        _p(f"  returned  : verdict=invalid  Hb=None  reason={result.get('reason')!r}")
        _p(_RULE)
        return
    f = result.get("features") or {}
    _p(f"  gate      : PASS")
    _p(f"  features  : a*={f.get('a_mean')}  EI={f.get('ei_mean')}  "
       f"RGB=({f.get('R_mean')},{f.get('G_mean')},{f.get('B_mean')})  n={f.get('n_pixels')}   [real model inputs]")
    final, hb_std, conf = result.get("Hb_estimate"), result.get("hb_std"), result.get("confidence")
    if calib and isinstance(final, (int, float)):
        scale = float(calib.get("scale", 1) or 1)
        offset = float(calib.get("offset", 0) or 0)
        raw = (final - offset) / scale if scale else final
        _p(f"  raw Hb    : {_fmt(raw)}  (hb_std={hb_std}  confidence={_fmt(conf)})   [before calibration]")
        _p(f"  calibrated: {_fmt(raw)} -> {_fmt(final)}   (scale={_fmt(scale)} offset={offset:+.2f})   [after calibration]")
    else:
        _p(f"  raw Hb    : {final}  (hb_std={hb_std}  confidence={_fmt(conf)})   [no calibration applied]")
    _p(f"  verdict   : {result.get('verdict')}   refer={result.get('refer')}   "
       f"(threshold={result.get('anemic_threshold')}  margin={result.get('refer_margin')})")
    _p(_RULE)


if DEV_LOG:
    print("[heal] dev request logging ON  (disable with HEAL_DEV_LOG=0)", flush=True)


def _image_from_bytes(raw: bytes) -> np.ndarray:
    return np.array(Image.open(io.BytesIO(raw)).convert("RGB"))


def _image_from_b64(s: str) -> np.ndarray:
    if isinstance(s, str) and s.startswith("data:") and "," in s:
        s = s.split(",", 1)[1]  # strip data-URI prefix
    return _image_from_bytes(base64.b64decode(s))


def _maybe_json(value):
    """Form fields arrive as strings; bbox / person_calibration may be JSON-encoded."""
    if value is None or value == "":
        return None
    if isinstance(value, (list, dict)):
        return value
    try:
        return json.loads(value)
    except (TypeError, ValueError):
        return value


def _coerce_age(value):
    """Age arrives as free-text now (e.g. '25', '25.0', ' 30 '). Accept any numeric string and
    round to whole years; return None if absent/blank/non-numeric. Age is required because it
    selects the pediatric-vs-adult clinical threshold (sex + age only -- not ethnicity)."""
    if value is None:
        return None
    s = str(value).strip()
    if not s:
        return None
    try:
        return int(round(float(s)))
    except (TypeError, ValueError):
        return None


def _norm_ethnicity(value):
    """Ethnicity is now ARBITRARY free text (e.g. 'Hong Kong', 'Vietnam', 'Nigeria') -- NOT a
    fixed enum. The Hb model is image-only (no eth_* features) and the threshold uses sex+age
    only, so any string is accepted verbatim (just echoed in the explanation). Blank -> None."""
    if value is None:
        return None
    s = str(value).strip()
    return s or None


def _run(image, age, sex, ethnicity, bbox, person_calibration) -> dict:
    age_years = _coerce_age(age)
    sex_str = str(sex).strip() if sex is not None and str(sex).strip() else None
    if age_years is None or sex_str is None:
        raise HTTPException(status_code=400, detail="age (a number) and sex are required")
    return predict(
        image,
        age=age_years,
        sex=sex_str,
        ethnicity=_norm_ethnicity(ethnicity),  # free-text; never validated, only echoed
        bbox=(tuple(bbox) if bbox else None),
        person_calibration=person_calibration,
    )


@app.get("/health")
def health() -> dict:
    bundle = load_model()
    _p(f"[{_ts()}] GET /health -> ok (model={bundle.get('model_name')})")
    return {"status": "ok", "model": bundle.get("model_name")}


@app.post("/predict")
async def do_predict(request: Request) -> dict:
    """Accepts EITHER multipart/form-data (image file + fields) OR JSON {image: base64, ...}."""
    ctype = request.headers.get("content-type", "")
    try:
        if "multipart/form-data" in ctype:
            form = await request.form()
            upload = form.get("image")
            if upload is None or not hasattr(upload, "read"):
                raise HTTPException(status_code=400, detail="missing 'image' file part")
            image = _image_from_bytes(await upload.read())
            age, sex, eth = form.get("age"), form.get("sex"), form.get("ethnicity")
            bbox = _maybe_json(form.get("bbox"))
            calibration = _maybe_json(form.get("person_calibration"))
        else:
            body = await request.json()
            if "image" not in body:
                raise HTTPException(status_code=400, detail="missing 'image' (base64) in JSON body")
            image = _image_from_b64(body["image"])
            age, sex, eth = body.get("age"), body.get("sex"), body.get("ethnicity")
            bbox = body.get("bbox")
            calibration = body.get("person_calibration")
        result = _run(image, age, sex, eth, bbox, calibration)
        _log_predict(image, age, sex, eth, bbox, calibration, result)
        return result
    except HTTPException:
        raise
    except Exception as exc:  # noqa: BLE001 - demo: surface decode/predict errors to the client
        _p(f"[{_ts()}] POST /predict  ERROR: {exc}")
        raise HTTPException(status_code=400, detail=f"prediction failed: {exc}")


@app.post("/calibrate")
async def do_calibrate(request: Request) -> dict:
    """Post-device calibrated value = a DEMO-UX weighted blend of the device reading and the
    camera estimate (default 90% device / 10% camera) -- NOT a 100% device snap, so the camera
    visibly contributes. Tune via HEAL_CALIB_DEVICE_WEIGHT or the optional `device_weight` field.

    Main-UI fields: `calibrated_Hb` (the value to show) + `calibration_applied` + `note`. The
    exact device/camera split is under `method` (subtle tooltip only -- keep out of the main UI).
    `mode/offset/scale/n` is the matching per-person correction to send back as
    `person_calibration` on future /predict calls (consistent with the blend).
    """
    body = await request.json()
    try:
        true_hb = float(body["true_device_Hb"])
        camera_hb = float(body["camera_Hb"])
    except (KeyError, TypeError, ValueError):
        raise HTTPException(status_code=400, detail="require numeric true_device_Hb and camera_Hb")
    try:
        weight = float(body.get("device_weight", CALIB_DEVICE_WEIGHT))
    except (TypeError, ValueError):
        weight = CALIB_DEVICE_WEIGHT
    weight = min(1.0, max(0.0, weight))

    blended = blend_device_camera(true_hb, camera_hb, weight)
    offset = weight * (true_hb - camera_hb)  # camera + offset == blended (correction matches shown value)
    result = {
        "calibrated_Hb": round(blended, 2),          # <- final value to SHOW now
        "calibration_applied": True,
        "note": "Calibrated to your device reading for future screenings.",
        "mode": "offset", "offset": round(offset, 4), "scale": 1.0, "n": 1,  # future /predict correction
        "method": {                                  # subtle tooltip only -- NOT the main UI
            "type": "weighted_blend",
            "device_weight": round(weight, 3),
            "camera_weight": round(1.0 - weight, 3),
            "device_Hb": round(true_hb, 2),
            "camera_Hb": round(camera_hb, 2),
            "formula": "final = device_weight*device_Hb + camera_weight*camera_Hb",
        },
    }
    if DEV_LOG:
        _p("\n" + _RULE)
        _p(f"[{_ts()}] POST /calibrate")
        _p(f"  inputs     : true_device_Hb={true_hb}  camera_Hb={camera_hb}  device_weight={weight}")
        _p(f"  blend      : {weight:.2f}*{true_hb} + {1 - weight:.2f}*{camera_hb} = {round(blended, 2)}  -> calibrated_Hb")
        _p(f"  correction : offset={offset:+.3f} scale=1.0  (for future camera estimates)")
        _p(_RULE)
    return result


@app.post("/analyze-lab-report")
async def analyze_lab_report(request: Request) -> dict:
    """Analyze an uploaded lab-test PDF with OpenAI and return a patient-friendly summary.

    ADDITIVE and independent of the Tier-1 model. Accepts the PDF either as a multipart file
    upload (field ``file``) OR a JSON body ``{"file": "<base64 PDF or data: URL>"}``. The OpenAI
    key is read from the server environment and is NEVER returned to the client. Inherits the
    app-level CORS (localhost:5173 + *.trycloudflare.com).

    Returns {"summary": str, "detailed_summary": str, "biomarkers": [...]}, or {"error": str}
    with 4xx/5xx. The model name is NEVER returned to the client.
    """
    ctype = request.headers.get("content-type", "")
    try:
        if "multipart/form-data" in ctype:
            form = await request.form()
            upload = form.get("file") or form.get("pdf")
            if upload is None or not hasattr(upload, "read"):
                return JSONResponse(status_code=400, content={"error": "missing 'file' (PDF) in multipart form"})
            pdf_bytes = await upload.read()
        else:
            body = await request.json()
            b64 = body.get("file") or body.get("pdf")
            if not isinstance(b64, str) or not b64:
                return JSONResponse(status_code=400, content={"error": "missing 'file' (base64 PDF) in JSON body"})
            if b64.startswith("data:") and "," in b64:
                b64 = b64.split(",", 1)[1]
            try:
                pdf_bytes = base64.b64decode(b64)
            except (ValueError, TypeError):
                return JSONResponse(status_code=400, content={"error": "invalid base64 PDF"})
    except Exception as exc:  # noqa: BLE001
        return JSONResponse(status_code=400, content={"error": f"could not read upload: {exc}"})

    try:
        result = analyze_lab_pdf(pdf_bytes)
    except LabReportError as exc:
        _p(f"[{_ts()}] POST /analyze-lab-report  ERROR ({exc.status}): {exc.message}")
        return JSONResponse(status_code=exc.status, content={"error": exc.message})
    except Exception as exc:  # noqa: BLE001 - never crash the server on an analysis failure
        _p(f"[{_ts()}] POST /analyze-lab-report  ERROR: {exc}")
        return JSONResponse(status_code=502, content={"error": f"lab report analysis failed: {exc}"})

    if DEV_LOG:
        _p("\n" + _RULE)
        _p(f"[{_ts()}] POST /analyze-lab-report")
        _p(f"  pdf        : {len(pdf_bytes)} bytes")
        _p(f"  model      : {DEFAULT_OPENAI_MODEL}")  # server-side log only; never in the response
        _p(f"  biomarkers : {len(result.get('biomarkers', []))} extracted")
        _p(f"  summary    : {str(result.get('summary', ''))[:120]}...")
        _p(_RULE)
    return result


@app.post("/ask-health-question")
async def ask_health_question(request: Request) -> dict:
    """Follow-up health Q&A answered as "Healy", grounded in optional lab-analysis context.

    ADDITIVE. Request JSON: {"question": "<text>", "context": {"summary", "detailed_summary",
    "biomarkers"}}. ``context`` is OPTIONAL — absent/empty means general health Q&A. The OpenAI key
    is read from the server environment and is NEVER returned to the client. Inherits the app-level
    CORS (localhost:5173 + *.trycloudflare.com).

    Returns {"answer": str}, or {"error": str} with a status (400 empty question, 503 no key,
    502 OpenAI failure). No model name or disclaimer is ever returned.
    """
    try:
        body = await request.json()
    except Exception:  # noqa: BLE001 - malformed/empty body
        return JSONResponse(status_code=400, content={"error": "invalid JSON body"})
    if not isinstance(body, dict):
        return JSONResponse(status_code=400, content={"error": "invalid JSON body"})
    question = body.get("question")
    context = body.get("context")

    try:
        result = answer_health_question(question, context)
    except LabReportError as exc:
        _p(f"[{_ts()}] POST /ask-health-question  ERROR ({exc.status}): {exc.message}")
        return JSONResponse(status_code=exc.status, content={"error": exc.message})
    except Exception as exc:  # noqa: BLE001 - never crash the server on an answer failure
        _p(f"[{_ts()}] POST /ask-health-question  ERROR: {exc}")
        return JSONResponse(status_code=502, content={"error": f"could not answer question: {exc}"})

    if DEV_LOG:
        _p("\n" + _RULE)
        _p(f"[{_ts()}] POST /ask-health-question")
        _p(f"  question   : {str(question)[:100]}")
        _p(f"  context    : {'yes' if isinstance(context, dict) and context else 'none'}")
        _p(f"  model      : {DEFAULT_OPENAI_MODEL}")  # server-side log only; never in the response
        _p(f"  answer     : {str(result.get('answer', ''))[:120]}...")
        _p(_RULE)
    return result


@app.post("/generate-action-plan")
async def generate_action_plan_route(request: Request) -> dict:
    """Generate a personalized 1-month action plan in 4 categories (nutrition/exercise/sleep/supplements).

    ADDITIVE. Request JSON: {"lab": {"summary","detailed_summary","biomarkers"}, "signals":
    {"calendar_free_slots": [...], "sleep": {"avg_hours", "note"}}}. The weekly Mensa menu is
    fetched + parsed SERVER-SIDE here (not by OpenAI, not by the frontend); if that fetch fails the
    plan is still produced and ``mensa_menu_used`` is false. The OpenAI key is read from the server
    environment and is NEVER returned. Inherits the app-level CORS.

    Returns {"action_plan": {nutrition[], exercise[], sleep[], supplements[]}, "mensa_menu_used": bool},
    or {"error": str} with 503 (no key) / 502 (OpenAI failure). No model name or disclaimer is returned.
    """
    try:
        body = await request.json()
    except Exception:  # noqa: BLE001 - tolerate missing/empty body (all inputs optional)
        body = {}
    if not isinstance(body, dict):
        body = {}
    lab = body.get("lab")
    signals = body.get("signals")

    menu = fetch_mensa_menu()  # server-side HTTP fetch + parse; None on any failure (graceful)
    menu_used = bool(menu and any(d.get("dishes") for d in menu.get("days", [])))

    try:
        plan = generate_action_plan(lab=lab, signals=signals, menu=menu)
    except LabReportError as exc:
        _p(f"[{_ts()}] POST /generate-action-plan  ERROR ({exc.status}): {exc.message}")
        return JSONResponse(status_code=exc.status, content={"error": exc.message})
    except Exception as exc:  # noqa: BLE001 - never crash the server on a generation failure
        _p(f"[{_ts()}] POST /generate-action-plan  ERROR: {exc}")
        return JSONResponse(status_code=502, content={"error": f"could not generate action plan: {exc}"})

    result = {"action_plan": plan, "mensa_menu_used": menu_used}
    if DEV_LOG:
        _p("\n" + _RULE)
        _p(f"[{_ts()}] POST /generate-action-plan")
        _p(f"  lab        : {'yes' if isinstance(lab, dict) and lab else 'none'}")
        _p(f"  signals    : {'yes' if isinstance(signals, dict) and signals else 'none'}")
        _p(f"  mensa menu : {'fetched' if menu_used else 'unavailable'}")
        _p(f"  model      : {DEFAULT_OPENAI_MODEL}")  # server-side log only; never in the response
        for cat in ("nutrition", "exercise", "sleep", "supplements"):
            _p(f"  {cat:10} : {len(plan.get(cat, []))} points")
        _p(_RULE)
    return result

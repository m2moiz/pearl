"""heal anemia screening — thin demo backend.

Today it serves a MOCKED camera estimate (via mock_predict, which reads
../shared/mock_scenarios.json). When Claude 1 ships the real model, swapping to it
is the ONE import line marked below — no other code, and no frontend code, changes.
"""

from typing import Any, Optional

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

# ── SWAP MOCK → REAL: change ONLY this import line ───────────────────────────
import mock_predict
from mock_predict import predict as _predict
# from heal_anemia.inference import predict as _predict   # REAL (Claude 1's model)
# ─────────────────────────────────────────────────────────────────────────────
from mock_predict import fit_personal_calibration, apply_calibration

app = FastAPI(title="heal anemia screening — demo backend")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


class PredictRequest(BaseModel):
    image: Optional[str] = None  # data URL; mock ignores, real model uses
    age: float
    sex: str
    ethnicity: Optional[str] = None
    card_bbox: Optional[Any] = None
    person_calibration: Optional[Any] = None
    scenario: Optional[str] = None  # mock-only demo hint; ignored by the real model


class CalibrateRequest(BaseModel):
    true_device_Hb: float
    camera_estimate: float


@app.get("/health")
def health():
    return {"ok": True}


@app.post("/predict")
def predict_endpoint(req: PredictRequest):
    # ── mock-only: select the live-demo scenario. Delete this block when wiring
    #    the real predict() — the call below is already identical for mock & real.
    if req.scenario:
        mock_predict.ACTIVE_SCENARIO = req.scenario
    # ─────────────────────────────────────────────────────────────────────────
    return _predict(
        req.image,
        req.age,
        req.sex,
        req.ethnicity,
        card_bbox=req.card_bbox,
        person_calibration=req.person_calibration,
    )


@app.post("/calibrate")
def calibrate_endpoint(req: CalibrateRequest):
    correction = fit_personal_calibration(req.true_device_Hb, req.camera_estimate)
    calibrated = apply_calibration(req.camera_estimate, correction)
    return {"correction": correction, "calibrated_Hb": calibrated}

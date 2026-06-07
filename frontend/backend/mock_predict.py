"""Mock mirror of Claude 1's inference API.

Only the CAMERA ESTIMATE is mocked, from ../shared/mock_scenarios.json — the same
file the frontend's in-browser fallback reads, so the two can never drift.
Calibration is REAL (single-point offset), not mocked.

Public surface mirrors the real package exactly:
    predict(image, age, sex, ethnicity, *, card_bbox=None, person_calibration=None)
        -> {"Hb_estimate": float, "flag": "anemic"|"not_anemic", "confidence": float}
    fit_personal_calibration(true_device_Hb, camera_estimate) -> correction
    apply_calibration(camera_estimate, correction) -> calibrated_Hb
"""

import json
from pathlib import Path

_SCEN_PATH = Path(__file__).resolve().parent.parent / "shared" / "mock_scenarios.json"
_DATA = json.loads(_SCEN_PATH.read_text())
DEFAULT_SCENARIO = _DATA.get("default", "anemic")

# The live-demo scenario. Set per request by the /predict endpoint (mock-only).
ACTIVE_SCENARIO = DEFAULT_SCENARIO


def _scenario(key=None):
    scen = _DATA["scenarios"]
    return scen.get(key or ACTIVE_SCENARIO, scen[DEFAULT_SCENARIO])


def predict(image, age, sex, ethnicity, *, card_bbox=None, person_calibration=None):
    """MOCKED camera-tier estimate. Returns the exact 3-field model contract.

    `image`, demographics, and `card_bbox` are accepted to match the real
    signature; the mock returns a canned scenario and ignores them.
    """
    s = _scenario()
    return {
        "Hb_estimate": float(s["Hb_estimate"]),
        "flag": s["flag"],
        "confidence": float(s["confidence"]),
    }


def fit_personal_calibration(true_device_Hb, camera_estimate):
    """REAL single-point calibration: offset mapping camera estimate -> device Hb."""
    offset = round(float(true_device_Hb) - float(camera_estimate), 2)
    return {
        "method": "single_point",
        "offset": offset,
        "n": 1,
        "anchor_device_Hb": float(true_device_Hb),
        "anchor_camera_Hb": float(camera_estimate),
    }


def apply_calibration(camera_estimate, correction):
    """REAL: apply a calibration correction to a camera estimate."""
    if not correction or "offset" not in correction:
        return round(float(camera_estimate), 1)
    return round(float(camera_estimate) + float(correction["offset"]), 1)

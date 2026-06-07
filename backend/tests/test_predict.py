"""Tests for the Tier-1 inference function (Step 11): predict() end-to-end on an injected
model bundle (no dependency on the trained artifact)."""

from __future__ import annotations

import numpy as np
import pytest
from sklearn.base import clone

from heal_anemia.features import extract_features
from heal_anemia.features.extract import FEATURE_GROUPS
from heal_anemia.inference import predict, referral_verdict
from heal_anemia.models import make_regressors

ENG = FEATURE_GROUPS["engineered"]


def _bundle(seed=0):
    """Train a small RF mapping redness -> Hb, so predictions have a known direction."""
    rng = np.random.default_rng(seed)
    rows, ys = [], []
    for _ in range(80):
        hb = rng.uniform(7, 16)
        r = 120 + hb * 6 + rng.normal(0, 3)
        g = 120 - hb * 2 + rng.normal(0, 3)
        b = 120 + rng.normal(0, 3)
        feats = extract_features(np.tile([r, g, b], (200, 1)))
        rows.append([feats[c] for c in ENG])
        ys.append(hb)
    rows_arr = np.array(rows)
    model = clone(make_regressors()["random_forest"])
    model.fit(rows_arr, np.array(ys))
    bounds = {c: [float(np.quantile(rows_arr[:, i], 0.01)), float(np.quantile(rows_arr[:, i], 0.99))]
              for i, c in enumerate(ENG)}
    means = {c: float(rows_arr[:, i].mean()) for i, c in enumerate(ENG)}
    return {"model": model, "feature_cols": ENG, "norm": "none",
            "model_name": "random_forest", "flag_score_threshold": 0.0,
            "feature_bounds": bounds, "feature_means": means,
            "gate_features": ["a_mean", "ei_mean", "s_mean"], "gate_pad": 0.5}


def _img(r, g, b):
    a = np.zeros((10, 10, 3), "uint8")
    a[:] = [r, g, b]
    return a


def test_referral_verdict_zones():
    assert referral_verdict(11.5, 12.0, 1.0) == ("low", True)
    assert referral_verdict(12.5, 12.0, 1.0) == ("borderline", True)
    assert referral_verdict(13.5, 12.0, 1.0) == ("clear", False)
    # boundaries: Hb == T -> borderline (refer); Hb == T+margin -> clear (no refer)
    assert referral_verdict(12.0, 12.0, 1.0) == ("borderline", True)
    assert referral_verdict(13.0, 12.0, 1.0) == ("clear", False)


def test_predict_structure_and_types():
    res = predict(_img(180, 110, 120), age=30, sex="M", model_bundle=_bundle())
    assert set(res) >= {"Hb_estimate", "flag", "refer", "verdict", "reason", "confidence",
                        "hb_std", "anemic_threshold", "refer_margin", "model"}
    assert isinstance(res["Hb_estimate"], float)
    assert isinstance(res["refer"], bool) and isinstance(res["flag"], bool)
    assert res["flag"] == res["refer"]            # flag is an alias of refer
    assert res["verdict"] in {"low", "borderline", "clear"}
    assert res["reason"] is None                  # valid image -> no reason
    assert res["refer_margin"] == 1.0
    assert 3.0 <= res["Hb_estimate"] <= 20.0
    # the MODEL's real ROI features are returned (single source of truth for the display)
    f = res["features"]
    assert {"a_mean", "ei_mean", "R_mean", "G_mean", "B_mean"} <= set(f)
    assert isinstance(f["a_mean"], (int, float)) and isinstance(f["ei_mean"], (int, float))


def test_predict_accepts_free_text_ethnicity():
    # Ethnicity is arbitrary free text now (e.g. "Hong Kong"); the Hb model is image-only, so it
    # must run and simply echo the string in the explanation (delta 0 -- not a model input).
    b = _bundle()
    res = predict(_img(180, 110, 120), age=30, sex="M", ethnicity="Hong Kong", model_bundle=b)
    assert res["Hb_estimate"] is not None
    demo = next(c for c in res["explanation"]["contributions"] if c["group"] == "demographics")
    assert demo["detail"]["ethnicity"] == "Hong Kong"
    assert demo["delta"] == 0.0


def test_predict_rejects_implausible_image():
    # A bright red screen is out-of-distribution; the gate must say "retake", not a number.
    res = predict(_img(255, 0, 0), age=30, sex="M", model_bundle=_bundle())
    assert res["verdict"] == "invalid"
    assert res["Hb_estimate"] is None
    assert res["refer"] is None
    assert isinstance(res["reason"], str) and res["reason"]
    assert res["explanation"] is None


def test_explanation_buckets_sum_to_prediction():
    b = _bundle()
    res = predict(_img(180, 110, 120), age=30, sex="M", model_bundle=b)
    ex = res["explanation"]
    assert {"baseline_hb", "final_hb", "contributions", "method"} <= set(ex)
    groups = {c["group"]: c for c in ex["contributions"]}
    assert {"redness", "brightness", "saturation_hue", "demographics"} <= set(groups)
    assert groups["demographics"]["delta"] == 0.0   # demographics not used by the Hb model
    # exact Shapley reconciliation (within rounding): baseline + image deltas == final
    img_delta = sum(groups[g]["delta"] for g in ("redness", "brightness", "saturation_hue"))
    assert abs(ex["baseline_hb"] + img_delta - ex["final_hb"]) < 0.06
    # final_hb is the RAW model output; with no calibration it equals the returned Hb
    assert abs(ex["final_hb"] - res["Hb_estimate"]) < 0.06


def test_explanation_final_is_raw_not_calibrated():
    b = _bundle()
    img = _img(180, 110, 120)
    base = predict(img, age=30, sex="M", model_bundle=b)
    cal = predict(img, age=30, sex="M", model_bundle=b,
                  person_calibration={"mode": "offset", "offset": 3.0, "scale": 1.0})
    # explanation reconciles to the raw model output -> unchanged by calibration
    assert abs(base["explanation"]["final_hb"] - cal["explanation"]["final_hb"]) < 1e-6
    # the displayed Hb is the calibrated one
    assert abs(cal["Hb_estimate"] - (base["Hb_estimate"] + 3.0)) < 0.06


def test_predict_direction_red_higher_than_pale():
    b = _bundle()
    hi = predict(_img(200, 90, 120), age=30, sex="M", model_bundle=b)   # red -> higher Hb
    lo = predict(_img(165, 105, 120), age=30, sex="M", model_bundle=b)  # paler (in-gamut) -> lower Hb
    assert hi["Hb_estimate"] > lo["Hb_estimate"]


def test_predict_bbox_selects_region():
    # The SAME image, boxed on a red vs pale region, must change the model's a*/Hb.
    b = _bundle()
    img = np.zeros((40, 80, 3), "uint8")
    img[:, :40] = [205, 92, 116]   # left: redder (in-gamut)
    img[:, 40:] = [168, 106, 120]  # right: paler (in-gamut)
    red = predict(img, age=30, sex="M", bbox=[0, 0, 40, 40], model_bundle=b)
    pale = predict(img, age=30, sex="M", bbox=[40, 0, 80, 40], model_bundle=b)
    assert red["features"]["a_mean"] > pale["features"]["a_mean"]
    assert red["Hb_estimate"] >= pale["Hb_estimate"]


def test_predict_degenerate_bbox_falls_back_to_full():
    b = _bundle()
    img = np.full((20, 20, 3), [200, 95, 115], "uint8")
    out = predict(img, age=30, sex="M", bbox=[5, 5, 5, 5], model_bundle=b)  # zero-area
    assert out["Hb_estimate"] is not None  # didn't crash; used the full image


def test_predict_applies_personal_calibration():
    b = _bundle()
    img = _img(180, 110, 120)
    base = predict(img, age=30, sex="M", model_bundle=b)["Hb_estimate"]
    cal = {"mode": "offset", "offset": 2.0, "scale": 1.0}
    shifted = predict(img, age=30, sex="M", model_bundle=b, person_calibration=cal)["Hb_estimate"]
    assert shifted == pytest.approx(base + 2.0, abs=1e-6)


def test_predict_verdict_low_when_hb_below_threshold():
    b = _bundle()
    img = _img(180, 110, 120)
    low = predict(img, age=30, sex="M", model_bundle=b,
                  person_calibration={"mode": "offset", "offset": -50.0, "scale": 1.0})
    assert low["verdict"] == "low" and low["refer"] is True and low["flag"] is True


def test_predict_verdict_clear_when_hb_well_above_threshold():
    b = _bundle()
    img = _img(180, 110, 120)
    hi = predict(img, age=30, sex="F", model_bundle=b,
                 person_calibration={"mode": "offset", "offset": 50.0, "scale": 1.0})
    assert hi["verdict"] == "clear" and hi["refer"] is False and hi["flag"] is False

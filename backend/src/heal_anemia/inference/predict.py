"""Tier-1 inference (Step 11): predict(image, age, sex, ethnicity) -> Hb + referral verdict.

This is the entry point a separate web app / API wires to. It runs the engineered pipeline
end to end: ROI pixels -> foreground mask -> (model's) normalization -> engineered features
-> regression -> optional personal calibration -> 3-tier referral verdict.

The verdict mirrors the product logic (camera screens, device confirms): the Hb estimate is
the hero number; the verdict is a REFERRAL decision (not a diagnosis), derived from the Hb
estimate vs the clinical threshold T with a small safety margin m (default 1.0 g/dL):
    low        Hb < T              -> refer to device
    borderline T <= Hb < T + m     -> refer to device  (sensitivity-first band)
    clear      Hb >= T + m         -> no action
`refer` (low OR borderline) is the screening-positive set; `flag` is kept as its alias.

`image` may be a file path or an RGB(A) numpy array. For a no-card phone photo, pass the
conjunctiva crop (or a `bbox`); a foreground mask drops near-black pixels either way.
"""

from __future__ import annotations

import math
from functools import lru_cache
from itertools import combinations
from pathlib import Path

import joblib
import numpy as np

from heal_anemia.calibration import apply_calibration
from heal_anemia.dataio.labels import clinical_threshold
from heal_anemia.features import extract_features, normalize
from heal_anemia.features.roi import load_rgb

DEFAULT_MODEL = Path(__file__).resolve().parents[3] / "models" / "engineered_hb_model.joblib"


@lru_cache(maxsize=2)
def load_model(path: str = str(DEFAULT_MODEL)) -> dict:
    return joblib.load(path)


def _crop_bbox(img, bbox):
    """Crop to bbox = [x0, y0, x1, y1] in PIXEL coords of `img` (top-left origin). Robust:
    coerces to ints, clamps to image bounds, orders the corners; a degenerate/empty box
    falls back to the full image (so a slightly-off client box can't break prediction)."""
    h, w = img.shape[:2]
    try:
        x0, y0, x1, y1 = (int(round(float(v))) for v in bbox)
    except (TypeError, ValueError):
        return img
    x0, x1 = sorted((max(0, min(x0, w)), max(0, min(x1, w))))
    y0, y1 = sorted((max(0, min(y0, h)), max(0, min(y1, h))))
    crop = img[y0:y1, x0:x1]
    return crop if crop.shape[0] >= 2 and crop.shape[1] >= 2 else img


def _roi_pixels(image, bbox=None, foreground_min: int = 25) -> np.ndarray:
    img = load_rgb(image) if isinstance(image, (str, Path)) else np.asarray(image)
    if img.ndim == 3 and img.shape[2] == 4:
        img = img[:, :, :3]
    if bbox is not None:
        img = _crop_bbox(img, bbox)
    pixels = img.reshape(-1, 3).astype(float)
    if foreground_min > 0:
        keep = pixels.max(axis=1) >= foreground_min
        if keep.sum() >= 1:
            pixels = pixels[keep]
    return pixels


def _hb_uncertainty(pipeline, X) -> float:
    final = pipeline.steps[-1][1]
    pre = pipeline[:-1].transform(X)
    if hasattr(final, "estimators_"):  # RandomForest -> spread across trees
        preds = np.array([tree.predict(pre)[0] for tree in final.estimators_])
        return float(preds.std())
    return float("nan")


REFER_MARGIN = 1.0  # g/dL safety band above the clinical threshold (sensitivity-first)


def referral_verdict(hb: float, threshold: float, margin: float = REFER_MARGIN):
    """Map an Hb estimate to (verdict, refer). low/borderline both -> refer to device."""
    if hb < threshold:
        return "low", True
    if hb < threshold + margin:
        return "borderline", True
    return "clear", False


def _quality_gate(feats: dict, bundle: dict):
    """Return the name of the first gate feature whose value is implausibly outside the
    training range, else None. The image isn't a valid conjunctiva ROI (e.g. a red screen).

    Bounds come from the training feature distribution stored in the bundle; we allow a pad
    of ``gate_pad`` * (p99 - p1) beyond [p1, p99]. Confidence/tree-spread does NOT separate
    out-of-distribution inputs reliably, so we gate on feature plausibility instead.
    """
    bounds = bundle.get("feature_bounds")
    gate = bundle.get("gate_features")
    pad = float(bundle.get("gate_pad", 0.5))
    if not bounds or not gate:
        return None
    for f in gate:
        if f not in bounds:
            continue
        lo, hi = bounds[f]
        rng = hi - lo
        v = feats.get(f)
        if v is None or not np.isfinite(v) or v < lo - pad * rng or v > hi + pad * rng:
            return f
    return None


# Group the model's engineered features into human-readable buckets for the explanation.
EXPLAIN_BUCKETS = {
    "redness": ["a_mean", "a_std", "a_p10", "a_p50", "a_p90", "ei_mean", "ei_std"],
    "brightness": ["L_mean", "v_mean"],
    "saturation_hue": ["b_mean", "gr_ratio", "rg_ratio", "h_mean", "s_mean"],
}


def _bucket_shapley(model, feature_cols, x_vec, means_vec):
    """Exact bucket-level Shapley with a single training-mean reference (background point).

    Game: v(S) = model( features in buckets S at their ACTUAL value, all others at the training
    MEAN ). Shapley value of each bucket = its marginal contribution averaged over all coalition
    orderings. With B buckets there are 2**B coalitions (here 8). By construction
    v({}) = f(mean) = baseline and v(all) = f(x) = prediction, so the Shapley values sum
    EXACTLY to f(x) - f(mean). This is TreeSHAP-style (mean background), aggregated to buckets
    and computed exactly by enumeration -- the real model's attribution, not a proxy.
    """
    idx = {c: i for i, c in enumerate(feature_cols)}
    groups = [(g, [idx[f] for f in members if f in idx]) for g, members in EXPLAIN_BUCKETS.items()]
    names = [g for g, _ in groups]
    n = len(groups)
    subsets = [frozenset(c) for r in range(n + 1) for c in combinations(range(n), r)]

    def vec_for(active):
        v = means_vec.copy()
        for bi in active:
            for fi in groups[bi][1]:
                v[fi] = x_vec[fi]
        return v

    preds = np.asarray(model.predict(np.array([vec_for(s) for s in subsets])), dtype=float)
    v = {s: float(p) for s, p in zip(subsets, preds)}
    baseline, final = v[frozenset()], v[frozenset(range(n))]
    phi = {}
    for bi in range(n):
        others = [j for j in range(n) if j != bi]
        total = 0.0
        for r in range(len(others) + 1):
            for combo in combinations(others, r):
                s = frozenset(combo)
                w = math.factorial(r) * math.factorial(n - r - 1) / math.factorial(n)
                total += w * (v[s | {bi}] - v[s])
        phi[names[bi]] = total
    return baseline, final, phi


def _build_explanation(bundle, feats, age, sex, ethnicity):
    """Per-prediction feature attribution (real model). None if the bundle lacks means."""
    means = bundle.get("feature_means")
    if not means:
        return None
    cols = bundle["feature_cols"]
    x_vec = np.array([feats[c] for c in cols], dtype=float)
    means_vec = np.array([means.get(c, 0.0) for c in cols], dtype=float)
    baseline, final, phi = _bucket_shapley(bundle["model"], cols, x_vec, means_vec)
    contributions = []
    for group, members in EXPLAIN_BUCKETS.items():
        detail = {f: round(float(feats[f]), 3) for f in members if f in feats}
        contributions.append({"group": group, "delta": round(phi.get(group, 0.0), 2), "detail": detail})
    contributions.append({
        "group": "demographics", "delta": 0.0,
        "detail": {"age": age, "sex": sex, "ethnicity": ethnicity},
        "note": "not used by the Hb model (image-only); it sets the referral threshold, not the Hb value",
    })
    return {
        "method": "bucket-level Shapley, training-mean reference (exact: image-bucket deltas sum to final_hb - baseline_hb)",
        "baseline_hb": round(baseline, 2),
        "contributions": contributions,
        "final_hb": round(final, 2),  # RAW model output (pre-calibration); calibration shifts the returned Hb separately
    }


def predict(image, age, sex, ethnicity=None, *, bbox=None, person_calibration=None,
            refer_margin: float = REFER_MARGIN, explain: bool = True, model_bundle=None) -> dict:
    bundle = model_bundle if model_bundle is not None else load_model()

    pixels = _roi_pixels(image, bbox=bbox)
    if bundle.get("norm", "none") != "none":
        pixels = normalize(pixels, bundle["norm"])
    feats = extract_features(pixels)

    # Quality/sanity gate: if the ROI is implausible (out-of-distribution colour stats), say
    # "retake" instead of returning a confident, meaningless number.
    bad_feature = _quality_gate(feats, bundle)
    if bad_feature is not None:
        threshold = clinical_threshold(sex, age, "years")
        return {
            "Hb_estimate": None,
            "verdict": "invalid",
            "refer": None,
            "flag": None,
            "reason": "retake — not a valid conjunctiva image",
            "confidence": None,
            "hb_std": None,
            "anemic_threshold": float(threshold),
            "refer_margin": float(refer_margin),
            "features": None,
            "explanation": None,
            "model": bundle.get("model_name"),
            "gate_feature": bad_feature,
        }

    X = np.array([[feats[c] for c in bundle["feature_cols"]]], dtype=float)

    raw_hb = float(bundle["model"].predict(X)[0])
    hb = float(apply_calibration(raw_hb, person_calibration)) if person_calibration is not None else raw_hb

    explanation = _build_explanation(bundle, feats, age, sex, ethnicity) if explain else None

    threshold = clinical_threshold(sex, age, "years")
    verdict, refer = referral_verdict(hb, threshold, refer_margin)

    hb_std = _hb_uncertainty(bundle["model"], X)
    confidence = float(1.0 / (1.0 + hb_std)) if np.isfinite(hb_std) else None
    return {
        "Hb_estimate": round(hb, 2),          # hero number (carry hb_std as its +/- band)
        "verdict": verdict,                   # 'low' | 'borderline' | 'clear'
        "refer": refer,                       # True => refer to the confirmatory device
        "flag": refer,                        # backward-compat alias of `refer`
        "reason": None,                       # set only on the 'invalid' quality-gate path
        "confidence": confidence,
        "hb_std": round(hb_std, 2) if np.isfinite(hb_std) else None,
        "anemic_threshold": float(threshold),
        "refer_margin": float(refer_margin),
        "features": {                         # the MODEL'S actual ROI features (same pixels)
            "a_mean": round(feats["a_mean"], 1),    # CIELAB a* (redness)
            "ei_mean": round(feats["ei_mean"], 3),  # erythema index = ln(R) - ln(G)
            "R_mean": round(feats["R_mean"]),
            "G_mean": round(feats["G_mean"]),
            "B_mean": round(feats["B_mean"]),
            "n_pixels": int(feats["n_pixels"]),
        },
        "explanation": explanation,           # per-prediction feature attribution (real model)
        "model": bundle.get("model_name"),
    }

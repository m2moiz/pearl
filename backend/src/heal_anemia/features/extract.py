"""Feature extraction (Step 6): device-robust engineered features over the ROI pixels,
plus a raw-RGB-summary arm (for the Step 9 ablation) and harmonized demographics.

Engineered features are physiological and ratio/colorimetric (hemoglobin absorbs green,
reflects red), so they depend far less on the camera than raw pixels:
- EI (erythema index) = ln(R) - ln(G)
- CIELAB a* (red-green axis) mean/std/percentiles, plus b*, L*
- chromaticity ratios and HSV statistics

The raw-RGB arm (R/G/B mean & std) is the deliberately device-dependent baseline the
ablation compares against. Demographics are harmonized to years + one-hot ethnicity over a
FIXED category list so feature columns line up across datasets in the LODO experiment.
"""

from __future__ import annotations

import numpy as np
import pandas as pd
from skimage.color import rgb2hsv, rgb2lab

from heal_anemia.dataio.labels import age_in_years
from heal_anemia.features.normalization import normalize
from heal_anemia.features.roi import get_roi

ETH_CATEGORIES = ("ghanaian", "italian", "indian", "chinese")

_ENGINEERED = [
    "ei_mean", "ei_std", "a_mean", "a_std", "a_p10", "a_p50", "a_p90",
    "b_mean", "L_mean", "gr_ratio", "rg_ratio", "h_mean", "s_mean", "v_mean",
]
_RAW_RGB = ["R_mean", "G_mean", "B_mean", "R_std", "G_std", "B_std"]
_DEMOGRAPHIC = ["age_years", "sex_M"] + [f"eth_{c}" for c in ETH_CATEGORIES] + ["eth_other"]

FEATURE_GROUPS = {
    "engineered": _ENGINEERED,
    "raw_rgb": _RAW_RGB,
    "demographic": _DEMOGRAPHIC,
}

_FEATURE_KEYS = _ENGINEERED + _RAW_RGB + ["n_pixels"]


def extract_features(pixels) -> dict:
    """Compute engineered + raw features from an (N, 3) array of RGB pixels (0-255)."""
    pix = np.asarray(pixels, dtype=np.float64)
    if pix.ndim != 2 or pix.shape[0] == 0:
        return {k: (0 if k == "n_pixels" else np.nan) for k in _FEATURE_KEYS}

    r, g, b = pix[:, 0], pix[:, 1], pix[:, 2]
    ei = np.log(r + 1.0) - np.log(g + 1.0)

    lab = rgb2lab((pix / 255.0).reshape(-1, 1, 3)).reshape(-1, 3)
    L, a, bb = lab[:, 0], lab[:, 1], lab[:, 2]
    hsv = rgb2hsv((pix / 255.0).reshape(-1, 1, 3)).reshape(-1, 3)

    eps = 1e-6
    return {
        "ei_mean": float(ei.mean()),
        "ei_std": float(ei.std()),
        "a_mean": float(a.mean()),
        "a_std": float(a.std()),
        "a_p10": float(np.percentile(a, 10)),
        "a_p50": float(np.percentile(a, 50)),
        "a_p90": float(np.percentile(a, 90)),
        "b_mean": float(bb.mean()),
        "L_mean": float(L.mean()),
        "gr_ratio": float(g.mean() / (r.mean() + eps)),
        "rg_ratio": float(r.mean() / (g.mean() + eps)),
        "h_mean": float(hsv[:, 0].mean()),
        "s_mean": float(hsv[:, 1].mean()),
        "v_mean": float(hsv[:, 2].mean()),
        "R_mean": float(r.mean()), "G_mean": float(g.mean()), "B_mean": float(b.mean()),
        "R_std": float(r.std()), "G_std": float(g.std()), "B_std": float(b.std()),
        "n_pixels": int(pix.shape[0]),
    }


def _get(row, key, default=None):
    try:
        return row[key]
    except (KeyError, TypeError, IndexError):
        return row.get(key, default) if hasattr(row, "get") else default


def demographic_features(row) -> dict:
    age = _get(row, "age")
    unit = _get(row, "age_unit", "years")
    try:
        years = age_in_years(age, unit) if age is not None and not pd.isna(age) else np.nan
    except (TypeError, ValueError):
        years = np.nan
    sex = str(_get(row, "sex", "")).strip().upper()
    eth = str(_get(row, "ethnicity", "")).strip().lower()
    feats = {"age_years": years, "sex_M": 1 if sex.startswith("M") else 0}
    for c in ETH_CATEGORIES:
        feats[f"eth_{c}"] = 1 if eth == c else 0
    feats["eth_other"] = 0 if eth in ETH_CATEGORIES else 1
    return feats


def extract_row(row, normalize_method: str = "none", foreground_min: int = 25, **norm_kwargs) -> dict:
    """ROI -> drop near-black background -> (optional normalize) -> features + demographics.

    ``foreground_min`` removes pixels whose max RGB channel is below the threshold. This
    strips the black padding around CP-AnemiC's thresholding-cropped conjunctiva (~74% of
    those crops) so features and normalization act on tissue, not background. Eyes-defy
    cutout pixels are already foreground, so it is a near-no-op there.
    """
    roi = get_roi(row)
    pixels = np.asarray(roi.pixels, dtype=np.float64)
    if foreground_min > 0 and pixels.shape[0] > 0:
        keep = pixels.max(axis=1) >= foreground_min
        if keep.sum() >= 1:
            pixels = pixels[keep]
    if normalize_method != "none":
        pixels = normalize(pixels, normalize_method, **norm_kwargs)
    feats = extract_features(pixels)
    feats.update(demographic_features(row))
    # carried-through metadata (not model features): ethnicity/source enable LODO grouping
    for key in ("subject_id", "source_dataset", "ethnicity", "Hb_value_g_dL", "anemic_label"):
        feats[key] = _get(row, key)
    return feats


def build_feature_table(manifest, normalize_method: str = "none", foreground_min: int = 25, **norm_kwargs):
    """Build the feature table for every manifest row. Rows whose ROI cannot be read are
    skipped and reported via the returned (table, skipped) — but here we keep it simple and
    drop silently-failing rows into a side list logged by the caller."""
    records, skipped = [], []
    for _, row in manifest.iterrows():
        try:
            records.append(
                extract_row(
                    row, normalize_method=normalize_method, foreground_min=foreground_min, **norm_kwargs
                )
            )
        except Exception as exc:  # noqa: BLE001
            skipped.append((_get(row, "subject_id"), type(exc).__name__))
    table = pd.DataFrame.from_records(records)
    lead = ["subject_id", "source_dataset", "ethnicity", "Hb_value_g_dL", "anemic_label"]
    ordered = lead + [c for c in table.columns if c not in lead]
    table = table[ordered]
    table.attrs["skipped"] = skipped
    return table

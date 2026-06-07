"""Tests for feature extraction (Step 6): engineered features (EI, a*, color/HSV stats),
demographic harmonization, and the feature-table builder."""

from __future__ import annotations

import numpy as np
import pandas as pd
from PIL import Image

from heal_anemia import schema
from heal_anemia.features import build_feature_table, extract_features, normalize
from heal_anemia.features.extract import FEATURE_GROUPS, demographic_features, extract_row


def _pixels(rgb, n=100):
    return np.tile(np.array(rgb, dtype=float), (n, 1))


def test_extract_features_gray_is_neutral():
    f = extract_features(_pixels([128, 128, 128]))
    assert abs(f["ei_mean"]) < 1e-6   # log R - log G == 0 for R==G
    assert abs(f["a_mean"]) < 1.0     # CIELAB a* of neutral gray ~ 0
    assert abs(f["b_mean"]) < 1.0


def test_extract_features_red_has_positive_ei_and_a():
    f = extract_features(_pixels([200, 40, 40]))
    assert f["ei_mean"] > 0   # R > G
    assert f["a_mean"] > 0    # red -> +a*
    assert f["R_mean"] == 200


def test_extract_features_has_expected_keys():
    f = extract_features(_pixels([150, 90, 90]))
    for k in (
        "ei_mean", "ei_std", "a_mean", "a_std", "a_p10", "a_p50", "a_p90",
        "b_mean", "L_mean", "R_mean", "G_mean", "B_mean", "gr_ratio",
        "h_mean", "s_mean", "v_mean", "n_pixels",
    ):
        assert k in f


def test_extract_features_empty_returns_nan():
    f = extract_features(np.zeros((0, 3)))
    assert np.isnan(f["a_mean"]) and f["n_pixels"] == 0


def test_demographic_features_age_harmonized_and_onehot():
    d = demographic_features({"age": 24, "age_unit": "months", "sex": "M", "ethnicity": "ghanaian"})
    assert d["age_years"] == 2.0 and d["sex_M"] == 1
    assert d["eth_ghanaian"] == 1 and d["eth_italian"] == 0
    d2 = demographic_features({"age": 30, "age_unit": "years", "sex": "F", "ethnicity": "italian"})
    assert d2["age_years"] == 30.0 and d2["sex_M"] == 0 and d2["eth_italian"] == 1


def test_feature_groups_partition_known_columns():
    assert set(FEATURE_GROUPS) >= {"engineered", "raw_rgb", "demographic"}
    assert "a_mean" in FEATURE_GROUPS["engineered"]
    assert "R_mean" in FEATURE_GROUPS["raw_rgb"]
    assert "age_years" in FEATURE_GROUPS["demographic"]


def _full_image_row(tmp_path, i, rgb, hb, label):
    p = tmp_path / f"img{i}.png"
    Image.fromarray(np.full((6, 6, 3), rgb, "uint8")).save(p)
    return {
        "image_path": str(p), "source_dataset": "cp_anemic", "Hb_value_g_dL": hb,
        "age": 24, "age_unit": "months", "sex": "M", "ethnicity": "ghanaian",
        "anemic_label": label, "has_card": False, "roi_type": schema.ROI_FULL_IMAGE,
        "mask_path": None, "subject_id": f"s{i}",
    }


def test_build_feature_table(tmp_path):
    man = pd.DataFrame([
        _full_image_row(tmp_path, 0, [200, 40, 40], 9.0, 1),   # red, anemic-low Hb
        _full_image_row(tmp_path, 1, [130, 120, 120], 14.0, 0),  # near-gray
    ])
    ft = build_feature_table(man)
    assert len(ft) == 2
    for col in ("ei_mean", "a_mean", "age_years", "sex_M", "anemic_label", "source_dataset", "subject_id"):
        assert col in ft.columns
    assert ft[["ei_mean", "a_mean", "R_mean"]].notna().all().all()
    a = ft.set_index("subject_id")["a_mean"]
    assert a["s0"] > a["s1"]  # the redder ROI has higher a*


def test_normalization_changes_features():
    cast = _pixels([200, 100, 60])
    base = extract_features(cast)["a_mean"]
    normed = extract_features(normalize(cast, "gray_world"))["a_mean"]
    assert abs(base - normed) > 1e-6


def test_extract_row_drops_black_background(tmp_path):
    # CP-AnemiC artifact: thresholding crop pads the conjunctiva with black background.
    # Foreground masking must compute features over the lit tissue only.
    img = np.zeros((10, 10, 3), "uint8")
    img[0:3, 0:3] = [200, 40, 40]  # 9 lit red px, 91 black px
    p = tmp_path / "i.png"
    Image.fromarray(img).save(p)
    row = {
        "image_path": str(p), "source_dataset": "cp_anemic", "roi_type": schema.ROI_FULL_IMAGE,
        "mask_path": None, "age": 24, "age_unit": "months", "sex": "M", "ethnicity": "ghanaian",
        "Hb_value_g_dL": 9.0, "anemic_label": 1, "subject_id": "x",
    }
    f_fg = extract_row(row, foreground_min=25)
    f_all = extract_row(row, foreground_min=0)
    assert f_fg["n_pixels"] == 9  # only the lit pixels
    assert f_fg["a_mean"] > f_all["a_mean"] + 5  # background dilutes a* toward 0

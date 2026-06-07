"""Tests for the cross-source experiment harness (Step 9): fit/predict Hb, evaluate
regression+flag, and run the pooled / cross-population protocols."""

from __future__ import annotations

import numpy as np
import pandas as pd
import pytest

from heal_anemia.eval import evaluate_predictions, fit_predict_hb, run_cross_source
from heal_anemia.models import make_regressors


def _synth(n=120, seed=0):
    rng = np.random.default_rng(seed)
    hb = rng.uniform(7, 16, n)
    df = pd.DataFrame({
        "a_mean": hb * 3 + rng.normal(0, 1, n),      # a* strongly tracks Hb
        "ei_mean": hb * 0.05 + rng.normal(0, 0.01, n),
        "Hb_value_g_dL": hb,
        "sex": ["M"] * n,
        "age": [30] * n,
        "age_unit": ["years"] * n,
        "source_dataset": ["eyes_defy"] * n,
        "ethnicity": ["italian"] * (n // 2) + ["indian"] * (n - n // 2),
        "subject_id": [f"s{i}" for i in range(n)],
    })
    df["anemic_label"] = (df["Hb_value_g_dL"] < 13).astype(int)
    return df


def test_fit_predict_and_evaluate_strong_signal():
    df = _synth()
    pred, _ = fit_predict_hb(df.iloc[:90], df.iloc[90:], ["a_mean", "ei_mean"], make_regressors()["ridge"])
    m = evaluate_predictions(df.iloc[90:], pred)
    assert m["hb_mae"] < 1.5            # strong signal -> low error
    assert "ba_loa_upper" in m
    assert m["clf_sensitivity"] >= 0.5  # catches anemic cases


def test_evaluate_predictions_with_harmonized_demographics():
    # the feature table carries age_years/sex_M instead of sex/age/age_unit
    df = pd.DataFrame({
        "Hb_value_g_dL": [9.0, 14.0, 11.5, 13.5],
        "anemic_label": [1, 0, 1, 0],
        "age_years": [30.0, 30.0, 30.0, 30.0],
        "sex_M": [0, 1, 0, 1],
    })
    m = evaluate_predictions(df, np.array([9.5, 13.0, 11.0, 14.0]))
    assert "hb_mae" in m and "clf_sensitivity" in m
    assert m["clf_n"] == 4


def test_run_cross_source_includes_pooled_and_cross_population():
    res = run_cross_source(_synth(), feature_cols=["a_mean", "ei_mean"], models=make_regressors())
    protocols = {r["protocol"] for r in res}
    assert "pooled_cv" in protocols
    assert "italian_vs_indian" in protocols
    # every result row carries the core metrics
    for r in res:
        assert {"model", "protocol", "fold", "hb_mae", "clf_sensitivity", "n_test"} <= set(r)


def _synth_multi(n=60, seed=0):
    """cp + eyes(italian/indian) + munich, with a* tracking Hb."""
    rng = np.random.default_rng(seed)

    def block(src, eth, k, age):
        hb = rng.uniform(8, 16, k)
        return pd.DataFrame({
            "a_mean": hb * 3 + rng.normal(0, 1, k), "ei_mean": hb * 0.05,
            "Hb_value_g_dL": hb, "sex": ["M"] * k, "age": [age] * k, "age_unit": ["years"] * k,
            "source_dataset": [src] * k, "ethnicity": [eth] * k,
        })

    df = pd.concat([
        block("cp_anemic", "ghanaian", n, 3),
        block("eyes_defy", "italian", n, 40),
        block("eyes_defy", "indian", n, 40),
        block("munich", "chinese", 20, 35),
    ], ignore_index=True)
    df["anemic_label"] = (df["Hb_value_g_dL"] < 13).astype(int)
    df["subject_id"] = [f"s{i}" for i in range(len(df))]
    return df


def test_fit_predict_hb_rejects_munich_in_training():
    df = _synth_multi()
    mun = df[df.source_dataset == "munich"]
    other = df[df.source_dataset != "munich"]
    train_with_munich = pd.concat([other.iloc[:20], mun.iloc[:1]])
    with pytest.raises(ValueError):
        fit_predict_hb(train_with_munich, other.iloc[20:30], ["a_mean", "ei_mean"], make_regressors()["ridge"])


def test_run_cross_source_munich_is_heldout_only():
    df = _synth_multi()
    res = run_cross_source(df, ["a_mean", "ei_mean"], make_regressors())
    protocols = {r["protocol"] for r in res}
    assert "munich_heldout" in protocols
    # pooled CV must EXCLUDE munich (it never trains, never tests in-domain)
    pooled = next(r for r in res if r["protocol"] == "pooled_cv")
    assert pooled["n_test"] == int((df.source_dataset != "munich").sum())
    # the munich fold tests exactly the munich rows
    mh = next(r for r in res if r["protocol"] == "munich_heldout")
    assert mh["n_test"] == int((df.source_dataset == "munich").sum())

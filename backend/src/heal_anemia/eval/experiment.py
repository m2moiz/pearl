"""Cross-source generalization experiment (Step 9).

Trains each model and evaluates it under several protocols so we can compare pooled vs
cross-source performance and pick the final model by *generalization* (per project rule):

- ``pooled_cv``        — k-fold CV over the given rows (optimistic; same-domain contrast)
- ``italian_vs_indian``— train one Eyes-defy population, test the other (both have signal):
                         the primary engineered generalization test
- ``cp_vs_eyes``       — train one source, test the other: honest out-of-domain stress case

The anemia flag is derived by regress-then-threshold using the per-row clinical cutoff; the
continuous anemia score (cutoff - predicted Hb) feeds AUC and the sensitivity-first metrics.
"""

from __future__ import annotations

import numpy as np
from sklearn.base import clone
from sklearn.model_selection import KFold

from heal_anemia.dataio.labels import clinical_threshold
from heal_anemia.eval.metrics import bland_altman, classification_metrics, regression_metrics

_METRIC_KEYS = (
    "hb_mae", "hb_rmse", "hb_bias",
    "clf_accuracy", "clf_auc", "clf_sensitivity", "clf_specificity",
)

# Sources that may ONLY ever appear in a test fold, never in training. Munich is our own,
# unseen, target-relevant population: keeping it fully out of training is the point — it
# proves generalization. This is enforced hard in fit_predict_hb below.
TRAIN_EXCLUDED_SOURCES = ("munich",)


def fit_predict_hb(train, test, feature_cols, estimator):
    if "source_dataset" in getattr(train, "columns", []):
        leaked = set(train["source_dataset"]) & set(TRAIN_EXCLUDED_SOURCES)
        if leaked:
            raise ValueError(
                f"held-out-only source(s) {sorted(leaked)} must never appear in a training "
                f"split (Munich is test-only / calibration-only)"
            )
    est = clone(estimator)
    est.fit(train[feature_cols].to_numpy(dtype=float), train["Hb_value_g_dL"].astype(float).to_numpy())
    pred = est.predict(test[feature_cols].to_numpy(dtype=float))
    return np.asarray(pred, dtype=float), est


def _anemia_score(df, pred_hb):
    # Works whether the frame carries harmonized demographics (age_years/sex_M, as in the
    # feature table) or the raw sex/age/age_unit columns (as in the manifest).
    if "age_years" in df.columns and "sex_M" in df.columns:
        sexes = np.where(df["sex_M"].to_numpy() == 1, "M", "F")
        ages = df["age_years"].to_numpy()
        thr = np.array([clinical_threshold(s, a, "years") for s, a in zip(sexes, ages)])
    else:
        thr = np.array([clinical_threshold(r.sex, r.age, r.age_unit) for r in df.itertuples(index=False)])
    return thr - np.asarray(pred_hb, dtype=float)  # higher => more likely anemic


def evaluate_predictions(test, pred_hb) -> dict:
    y_hb = test["Hb_value_g_dL"].astype(float).to_numpy()
    reg = regression_metrics(y_hb, pred_hb)
    ba = bland_altman(y_hb, pred_hb)
    score = _anemia_score(test, pred_hb)
    clf = classification_metrics(test["anemic_label"].astype(int).to_numpy(), score, threshold=1e-9)
    out = {f"hb_{k}": v for k, v in reg.items()}
    out.update({"ba_bias": ba["bias"], "ba_loa_lower": ba["loa_lower"], "ba_loa_upper": ba["loa_upper"]})
    out.update({f"clf_{k}": v for k, v in clf.items()})
    return out


def _result(protocol, fold, model, n_test, metrics):
    row = {"protocol": protocol, "fold": fold, "model": model, "n_test": int(n_test)}
    for k in _METRIC_KEYS:
        row[k] = metrics.get(k)
    return row


def _eval_split(train, test, feature_cols, models, protocol, fold):
    rows = []
    for name, est in models.items():
        pred, _ = fit_predict_hb(train, test, feature_cols, est)
        rows.append(_result(protocol, fold, name, len(test), evaluate_predictions(test, pred)))
    return rows


def pooled_cv(df, feature_cols, models, n_splits: int = 5, seed: int = 0):
    rows = []
    kf = KFold(n_splits=n_splits, shuffle=True, random_state=seed)
    for name, est in models.items():
        oof = np.full(len(df), np.nan)
        for tr_idx, va_idx in kf.split(np.arange(len(df))):
            pred, _ = fit_predict_hb(df.iloc[tr_idx], df.iloc[va_idx], feature_cols, est)
            oof[va_idx] = pred
        rows.append(_result("pooled_cv", f"{n_splits}fold", name, len(df), evaluate_predictions(df, oof)))
    return rows


def run_cross_source(df, feature_cols, models, n_splits: int = 5, seed: int = 0):
    """Run every applicable protocol; returns a flat list of result dicts.

    Munich (and any TRAIN_EXCLUDED_SOURCES) is kept out of pooled CV and every train split,
    and appears ONLY as the held-out ``munich_heldout`` fold (train on CP-AnemiC + Eyes-defy).
    """
    trainable = df[~df["source_dataset"].isin(TRAIN_EXCLUDED_SOURCES)]
    results = list(pooled_cv(trainable, feature_cols, models, n_splits, seed))

    eyes = trainable[trainable["source_dataset"] == "eyes_defy"]
    if {"italian", "indian"} <= set(eyes["ethnicity"].unique()):
        it = eyes[eyes["ethnicity"] == "italian"]
        ind = eyes[eyes["ethnicity"] == "indian"]
        results += _eval_split(it, ind, feature_cols, models, "italian_vs_indian", "train_italian_test_indian")
        results += _eval_split(ind, it, feature_cols, models, "italian_vs_indian", "train_indian_test_italian")

    if {"cp_anemic", "eyes_defy"} <= set(trainable["source_dataset"].unique()):
        cp = trainable[trainable["source_dataset"] == "cp_anemic"]
        ey = trainable[trainable["source_dataset"] == "eyes_defy"]
        results += _eval_split(cp, ey, feature_cols, models, "cp_vs_eyes", "train_cp_test_eyes")
        results += _eval_split(ey, cp, feature_cols, models, "cp_vs_eyes", "train_eyes_test_cp")

    # Munich: held-out ONLY. Train on CP-AnemiC + Eyes-defy, test on Munich.
    if "munich" in set(df["source_dataset"].unique()):
        munich = df[df["source_dataset"] == "munich"]
        train = trainable[trainable["source_dataset"].isin(["cp_anemic", "eyes_defy"])]
        if len(munich) and len(train):
            results += _eval_split(train, munich, feature_cols, models,
                                   "munich_heldout", "train_cp+eyes_test_munich")

    return results

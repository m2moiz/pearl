"""Evaluation metrics (Step 8).

Regression: MAE, RMSE, bias (mean pred-true). Bland-Altman: bias + 95% limits of agreement.
Classification: accuracy, AUC, sensitivity, specificity from a continuous anemia score
(higher = more likely anemic) thresholded at ``threshold``. ``threshold_for_sensitivity``
picks the highest score-threshold that still achieves a target sensitivity — the project
prioritizes minimizing false negatives.
"""

from __future__ import annotations

import numpy as np
from sklearn.metrics import roc_auc_score, roc_curve


def regression_metrics(y_true, y_pred) -> dict:
    yt = np.asarray(y_true, dtype=float)
    yp = np.asarray(y_pred, dtype=float)
    err = yp - yt
    return {
        "mae": float(np.mean(np.abs(err))),
        "rmse": float(np.sqrt(np.mean(err ** 2))),
        "bias": float(np.mean(err)),
        "n": int(yt.size),
    }


def bland_altman(y_true, y_pred) -> dict:
    yt = np.asarray(y_true, dtype=float)
    yp = np.asarray(y_pred, dtype=float)
    diff = yp - yt
    bias = float(np.mean(diff))
    sd = float(np.std(diff, ddof=1)) if diff.size > 1 else 0.0
    return {
        "bias": bias,
        "sd_diff": sd,
        "loa_lower": bias - 1.96 * sd,
        "loa_upper": bias + 1.96 * sd,
        "n": int(yt.size),
    }


def classification_metrics(y_true, y_score, threshold: float = 0.5) -> dict:
    yt = np.asarray(y_true, dtype=int)
    ys = np.asarray(y_score, dtype=float)
    pred = (ys >= threshold).astype(int)
    tp = int(np.sum((pred == 1) & (yt == 1)))
    fp = int(np.sum((pred == 1) & (yt == 0)))
    fn = int(np.sum((pred == 0) & (yt == 1)))
    tn = int(np.sum((pred == 0) & (yt == 0)))
    sensitivity = tp / (tp + fn) if (tp + fn) else float("nan")
    specificity = tn / (tn + fp) if (tn + fp) else float("nan")
    accuracy = (tp + tn) / yt.size if yt.size else float("nan")
    try:
        auc = float(roc_auc_score(yt, ys)) if len(np.unique(yt)) == 2 else float("nan")
    except ValueError:
        auc = float("nan")
    return {
        "accuracy": float(accuracy),
        "auc": auc,
        "sensitivity": float(sensitivity),
        "specificity": float(specificity),
        "tp": tp, "fp": fp, "fn": fn, "tn": tn,
        "threshold": float(threshold),
        "n": int(yt.size),
    }


def threshold_for_sensitivity(y_true, y_score, target: float = 0.95) -> float:
    """Highest score-threshold whose sensitivity (TPR) is >= target (min false negatives)."""
    yt = np.asarray(y_true, dtype=int)
    ys = np.asarray(y_score, dtype=float)
    fpr, tpr, thr = roc_curve(yt, ys)
    meets = np.where(tpr >= target)[0]
    if meets.size == 0:
        return float(np.min(ys))
    # roc_curve thresholds are descending; the first qualifying index has the highest
    # threshold and the lowest fpr among those meeting the sensitivity target.
    chosen = thr[meets[0]]
    if not np.isfinite(chosen):  # sklearn prepends +inf
        chosen = float(np.max(ys))
    return float(chosen)

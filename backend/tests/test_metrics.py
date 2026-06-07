"""Tests for evaluation metrics (Step 8): regression, Bland-Altman, classification
(sensitivity-first), and the sensitivity-targeting threshold."""

from __future__ import annotations

import numpy as np
import pytest

from heal_anemia.eval import (
    bland_altman,
    classification_metrics,
    regression_metrics,
    threshold_for_sensitivity,
)


def test_regression_metrics():
    m = regression_metrics([10, 12, 14], [11, 11, 15])  # errors pred-true = [1, -1, 1]
    assert m["mae"] == pytest.approx(1.0)
    assert m["rmse"] == pytest.approx(1.0)
    assert m["bias"] == pytest.approx(1 / 3)
    assert m["n"] == 3


def test_bland_altman_limits_of_agreement():
    ba = bland_altman([10, 12, 14], [11, 11, 15])  # diffs = [1, -1, 1]
    sd = np.std([1, -1, 1], ddof=1)
    assert ba["bias"] == pytest.approx(1 / 3)
    assert ba["loa_upper"] == pytest.approx(1 / 3 + 1.96 * sd)
    assert ba["loa_lower"] == pytest.approx(1 / 3 - 1.96 * sd)


def test_classification_metrics_perfect():
    m = classification_metrics([0, 0, 1, 1], [0.1, 0.6, 0.7, 0.8], threshold=0.65)
    assert m["accuracy"] == 1.0
    assert m["sensitivity"] == 1.0
    assert m["specificity"] == 1.0
    assert m["auc"] == 1.0


def test_classification_metrics_confusion_counts():
    # true [0,0,1,1], score [0.1,0.6,0.55,0.8], thr 0.5 -> preds [0,1,1,1]
    m = classification_metrics([0, 0, 1, 1], [0.1, 0.6, 0.55, 0.8], threshold=0.5)
    assert (m["tp"], m["fp"], m["fn"], m["tn"]) == (2, 1, 0, 1)
    assert m["sensitivity"] == 1.0
    assert m["specificity"] == 0.5


def test_threshold_for_sensitivity_catches_all_positives():
    y, s = [0, 0, 1, 1], [0.1, 0.6, 0.55, 0.8]
    thr = threshold_for_sensitivity(y, s, target=1.0)
    m = classification_metrics(y, s, threshold=thr)
    assert m["sensitivity"] >= 1.0  # no false negatives at the chosen threshold

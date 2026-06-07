"""Evaluation: metrics, Bland-Altman, and the cross-source generalization experiment."""

from heal_anemia.eval.experiment import (
    evaluate_predictions,
    fit_predict_hb,
    pooled_cv,
    run_cross_source,
)
from heal_anemia.eval.metrics import (
    bland_altman,
    classification_metrics,
    regression_metrics,
    threshold_for_sensitivity,
)

__all__ = [
    "bland_altman",
    "classification_metrics",
    "regression_metrics",
    "threshold_for_sensitivity",
    "evaluate_predictions",
    "fit_predict_hb",
    "pooled_cv",
    "run_cross_source",
]

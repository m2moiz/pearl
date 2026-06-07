"""Tests for the estimator factory (Step 7): three regressors that fit and predict."""

from __future__ import annotations

import numpy as np
from sklearn.metrics import mean_absolute_error

from heal_anemia.models import make_classifiers, make_regressors


def test_factory_keys():
    assert set(make_regressors()) == {"ridge", "random_forest", "gradient_boosting"}
    assert set(make_classifiers()) == {"ridge", "random_forest", "gradient_boosting"}


def test_regressors_fit_and_predict():
    rng = np.random.default_rng(0)
    X = rng.normal(size=(60, 3))
    y = 2 * X[:, 0] + rng.normal(scale=0.1, size=60)
    for model in make_regressors().values():
        model.fit(X, y)
        assert model.predict(X).shape == (60,)
    ridge = make_regressors()["ridge"]
    ridge.fit(X, y)
    assert mean_absolute_error(y, ridge.predict(X)) < 0.5  # recovers the linear signal


def test_regressors_handle_nan_features():
    rng = np.random.default_rng(1)
    X = rng.normal(size=(40, 3))
    X[0, 0] = np.nan  # imputation should keep it fittable
    y = X[:, 1].copy()
    y[0] = 0.0
    for model in make_regressors().values():
        model.fit(X, y)
        assert np.isfinite(model.predict(X)).all()

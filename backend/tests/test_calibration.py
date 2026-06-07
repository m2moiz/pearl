"""Tests for personal calibration (Step 10): per-person offset / offset+scale correction."""

from __future__ import annotations

import numpy as np
import pytest

from heal_anemia.calibration import (
    apply_calibration,
    blend_device_camera,
    fit_personal_calibration,
)


def test_blend_device_camera_default_weight():
    # default 90% device + 10% camera
    assert blend_device_camera(14.5, 12.85) == pytest.approx(0.9 * 14.5 + 0.1 * 12.85)


def test_blend_device_camera_extremes_and_clamp():
    assert blend_device_camera(14.5, 12.85, 1.0) == pytest.approx(14.5)    # all device
    assert blend_device_camera(14.5, 12.85, 0.0) == pytest.approx(12.85)   # all camera
    assert blend_device_camera(14.5, 12.85, 2.0) == pytest.approx(14.5)    # clamp > 1
    assert blend_device_camera(14.5, 12.85, -1.0) == pytest.approx(12.85)  # clamp < 0


def test_blend_device_camera_custom_weight():
    assert blend_device_camera(14.0, 10.0, 0.75) == pytest.approx(0.75 * 14.0 + 0.25 * 10.0)


def test_offset_calibration_single_reading():
    cal = fit_personal_calibration(true_hb=13.0, camera_hb=11.0)
    assert cal["mode"] == "offset"
    assert cal["offset"] == pytest.approx(2.0)
    assert cal["scale"] == pytest.approx(1.0)
    assert apply_calibration(12.0, cal) == pytest.approx(14.0)


def test_offset_scale_two_readings_pure_offset():
    cal = fit_personal_calibration([12.0, 16.0], [10.0, 14.0])  # true = camera + 2
    assert cal["mode"] == "offset_scale"
    assert apply_calibration(10.0, cal) == pytest.approx(12.0)
    assert apply_calibration(14.0, cal) == pytest.approx(16.0)


def test_offset_scale_recovers_slope():
    cal = fit_personal_calibration([12.0, 26.0], [10.0, 20.0])  # slope 1.4, offset -2
    assert cal["scale"] == pytest.approx(1.4)
    assert cal["offset"] == pytest.approx(-2.0)
    assert apply_calibration(15.0, cal) == pytest.approx(19.0)


def test_apply_calibration_on_array():
    cal = fit_personal_calibration(13.0, 11.0)
    out = apply_calibration(np.array([11.0, 12.0]), cal)
    assert list(out) == [13.0, 14.0]


def test_mismatched_lengths_raise():
    with pytest.raises(ValueError):
        fit_personal_calibration([12.0, 13.0], [10.0])

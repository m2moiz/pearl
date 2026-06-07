"""Tests for color normalization primitives (Step 4): gray-world, shades-of-gray,
card normalization. Synthetic images with known answers."""

from __future__ import annotations

import numpy as np
import pytest

from heal_anemia.features import (
    card_normalize,
    gray_world,
    normalize,
    shades_of_gray,
    white_means_from_bbox,
)


def _cast_image(seed: int = 0) -> np.ndarray:
    """A neutral 'gray' scene with a multiplicative per-channel color cast applied.
    Values stay < 255 after balancing so clipping does not affect the assertions."""
    rng = np.random.default_rng(seed)
    base = rng.uniform(20, 150, (16, 16))
    return np.stack([base * 1.4, base * 1.0, base * 0.7], axis=-1)


def test_card_normalize_maps_white_patch_to_target():
    img = np.full((3, 3, 3), [250.0, 200.0, 150.0])
    out = card_normalize(img, white_means=(250, 200, 150), target=200.0)
    assert np.allclose(out, 200.0)


def test_card_normalize_scales_linearly():
    img = np.full((4, 4, 3), [125.0, 100.0, 75.0])  # half of the white means
    out = card_normalize(img, white_means=(250, 200, 150), target=200.0)
    assert np.allclose(out, 100.0)


def test_white_means_from_bbox():
    img = np.zeros((10, 10, 3))
    img[2:5, 2:5] = [200, 210, 220]
    wm = white_means_from_bbox(img, (2, 2, 5, 5))  # (x0, y0, x1, y1)
    assert np.allclose(wm, [200, 210, 220])


def test_gray_world_balances_channel_means():
    out = gray_world(_cast_image())
    means = out.reshape(-1, 3).mean(axis=0)
    assert np.allclose(means, means.mean())  # color cast removed


def test_shades_of_gray_p1_equals_gray_world():
    img = _cast_image(1)
    assert np.allclose(shades_of_gray(img, p=1), gray_world(img))


def test_normalize_none_is_identity():
    img = _cast_image(2)
    assert np.allclose(normalize(img, "none"), img)


def test_normalize_dispatch_and_unknown_method():
    img = _cast_image(3)
    assert np.allclose(normalize(img, "gray_world"), gray_world(img))
    assert np.allclose(normalize(img, "shades_of_gray", p=1), shades_of_gray(img, p=1))
    with pytest.raises(ValueError):
        normalize(img, "bogus")

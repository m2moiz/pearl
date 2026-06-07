"""Color normalization to mitigate device/lighting batch effects (Step 4).

Three primitives, applied per source by the feature pipeline (Step 6) and toggled in the
normalization on/off ablation (Step 9):

- ``card_normalize`` — Collings et al. (2016): scale each channel so the in-frame white
  reference card reads a fixed target (~200). Used where a color card is present (Munich).
- ``gray_world`` / ``shades_of_gray`` — illuminant estimation (Finlayson & Trezzi 2004,
  Minkowski p-norm; gray-world is p=1, max-RGB is p=inf). Universal fallback for the public
  sets, which have no card. NOTE: these assume a color-diverse scene, so they suit
  Eyes-defy's full-eye images (sclera ~ neutral anchor) better than CP-AnemiC's all-red
  pre-cropped conjunctiva — the ablation quantifies the effect.

All functions take an RGB array (uint8 or float) and return a float64 array in [0, 255].
"""

from __future__ import annotations

import numpy as np

_METHODS = ("none", "gray_world", "shades_of_gray", "card")


def _as_float(image) -> np.ndarray:
    return np.asarray(image, dtype=np.float64)


def gray_world(image) -> np.ndarray:
    """Gray-world: scale channels so their means are equal (removes color cast)."""
    img = _as_float(image)
    means = img.reshape(-1, img.shape[-1]).mean(axis=0)
    gray = means.mean()
    gains = np.where(means > 0, gray / means, 1.0)
    return np.clip(img * gains, 0.0, 255.0)


def shades_of_gray(image, p: float = 6.0) -> np.ndarray:
    """Shades-of-gray illuminant correction via the Minkowski p-norm (p=1 == gray-world)."""
    img = _as_float(image)
    flat = img.reshape(-1, img.shape[-1])
    if np.isinf(p):
        est = flat.max(axis=0)
    else:
        est = np.mean(flat ** p, axis=0) ** (1.0 / p)
    gray = est.mean()
    gains = np.where(est > 0, gray / est, 1.0)
    return np.clip(img * gains, 0.0, 255.0)


def white_means_from_bbox(image, bbox) -> tuple:
    """Mean per-channel value of the white-card patch given a bbox ``(x0, y0, x1, y1)``."""
    x0, y0, x1, y1 = bbox
    patch = _as_float(image)[y0:y1, x0:x1]
    return tuple(patch.reshape(-1, patch.shape[-1]).mean(axis=0))


def card_normalize(image, white_means, target: float = 200.0) -> np.ndarray:
    """Collings card normalization: per channel, value * target / white_mean_channel."""
    img = _as_float(image)
    white = np.asarray(white_means, dtype=np.float64)
    gains = np.where(white > 0, target / white, 1.0)
    return np.clip(img * gains, 0.0, 255.0)


def normalize(image, method: str = "shades_of_gray", **kwargs) -> np.ndarray:
    """Dispatch to a normalization method. ``method`` in {none, gray_world, shades_of_gray, card}."""
    if method == "none":
        return _as_float(image)
    if method == "gray_world":
        return gray_world(image)
    if method == "shades_of_gray":
        return shades_of_gray(image, p=kwargs.get("p", 6.0))
    if method == "card":
        return card_normalize(image, white_means=kwargs["white_means"], target=kwargs.get("target", 200.0))
    raise ValueError(f"unknown normalization method {method!r}; expected one of {list(_METHODS)}")

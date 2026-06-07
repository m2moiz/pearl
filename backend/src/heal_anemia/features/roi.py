"""ROI selection (Step 5): turn a manifest row into the set of conjunctiva pixels.

Handles the forms that actually occur across our sources:

- ``full_image`` (CP-AnemiC) — images are already cropped to the conjunctiva; the ROI is
  every pixel.
- ``mask`` (Eyes-defy) — the provided mask file is an **RGBA cutout** (1067x800), whose
  alpha channel is the segmentation and whose RGB is the segmented conjunctiva color. ROI
  pixels are taken straight from the cutout where alpha > threshold, so the raw (12 MP,
  differently-oriented) jpg is never needed for ROI. A plain 2-D binary mask aligned to the
  original image is also supported (resized with nearest-neighbour if dimensions differ).
- ``bbox`` (Munich) — crop the original image to ``row['bbox'] = (x0, y0, x1, y1)``; the
  assisted bbox tool that fills this in arrives with the Munich data (Step 12).
"""

from __future__ import annotations

import contextlib
import os
import sys
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

from heal_anemia import schema


@contextlib.contextmanager
def _suppress_c_stderr():
    """Silence C-level stderr (libpng emits 'iCCP: CRC error' for the malformed-profile
    Eyes-defy PNGs on every cv2 read). Python exceptions are unaffected."""
    sys.stderr.flush()
    saved = os.dup(2)
    devnull = os.open(os.devnull, os.O_WRONLY)
    try:
        os.dup2(devnull, 2)
        yield
    finally:
        os.dup2(saved, 2)
        os.close(devnull)
        os.close(saved)


@dataclass
class RoiResult:
    pixels: np.ndarray  # (N, 3) uint8 RGB pixels inside the ROI
    mask: np.ndarray    # (H, W) bool ROI mask in the coordinate space of `image`
    image: np.ndarray   # (H, W, 3) uint8 image that `mask` indexes into


def load_rgb(path) -> np.ndarray:
    """Load an image as an (H, W, 3) uint8 RGB array (drops alpha / converts modes).

    Falls back to OpenCV when PIL refuses the file: many Eyes-defy PNGs carry a malformed
    iCCP chunk that PIL's strict libpng rejects (UnidentifiedImageError) but cv2 decodes.
    """
    try:
        return np.array(Image.open(Path(path)).convert("RGB"))
    except Exception:
        with _suppress_c_stderr():
            bgr = cv2.imread(str(path), cv2.IMREAD_COLOR)
        if bgr is None:
            raise
        return cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)


def _load_raw(path) -> np.ndarray:
    """Load an image keeping its native channels (so RGBA cutouts retain alpha)."""
    try:
        return np.array(Image.open(Path(path)))
    except Exception:
        with _suppress_c_stderr():
            arr = cv2.imread(str(path), cv2.IMREAD_UNCHANGED)
        if arr is None:
            raise
        if arr.ndim == 3 and arr.shape[2] == 4:
            return cv2.cvtColor(arr, cv2.COLOR_BGRA2RGBA)
        if arr.ndim == 3 and arr.shape[2] == 3:
            return cv2.cvtColor(arr, cv2.COLOR_BGR2RGB)
        return arr


def _binary_mask(mask_arr: np.ndarray, shape) -> np.ndarray:
    if mask_arr.ndim == 3:
        mask_arr = mask_arr[:, :, :3].mean(axis=2)
    if mask_arr.shape != tuple(shape):
        resized = Image.fromarray(mask_arr.astype("uint8")).resize(
            (shape[1], shape[0]), Image.NEAREST
        )
        mask_arr = np.array(resized)
    return mask_arr > 127


def get_roi(row, alpha_threshold: int = 127) -> RoiResult:
    """Extract the ROI for one manifest row (dict or pandas Series)."""
    roi_type = row.get("roi_type") or schema.ROI_FULL_IMAGE
    mask_path = row.get("mask_path")

    if roi_type == schema.ROI_MASK and mask_path and not _is_missing(mask_path):
        m = _load_raw(mask_path)
        if m.ndim == 3 and m.shape[2] == 4:
            # RGBA cutout: ROI pixels and mask both come from the cutout itself.
            rgb = m[:, :, :3].astype(np.uint8)
            mask = m[:, :, 3] > alpha_threshold
            return RoiResult(pixels=rgb[mask], mask=mask, image=rgb)
        # 2-D (or 3-channel) binary mask aligned to the original image.
        image = load_rgb(row["image_path"])
        mask = _binary_mask(m, image.shape[:2])
        return RoiResult(pixels=image[mask], mask=mask, image=image)

    if roi_type == schema.ROI_BBOX:
        image = load_rgb(row["image_path"])
        mask = np.zeros(image.shape[:2], dtype=bool)
        bbox = row.get("bbox")
        if bbox and not _is_missing(bbox):
            x0, y0, x1, y1 = bbox
            mask[y0:y1, x0:x1] = True
        else:
            mask[:] = True  # no bbox yet -> whole image
        return RoiResult(pixels=image[mask], mask=mask, image=image)

    # full_image (default)
    image = load_rgb(row["image_path"])
    mask = np.ones(image.shape[:2], dtype=bool)
    return RoiResult(pixels=image[mask], mask=mask, image=image)


def _is_missing(value) -> bool:
    if value is None:
        return True
    try:
        import math

        return isinstance(value, float) and math.isnan(value)
    except (TypeError, ValueError):
        return False

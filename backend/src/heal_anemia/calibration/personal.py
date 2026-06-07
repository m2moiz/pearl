"""Personal calibration (Step 10).

Turns the population-level camera Hb estimate into an individual-tracking signal using one
or more true device Hb readings (AllTest AHR 100):

- ONE reading  -> offset only:   corrected = camera + (true - camera)
- 2+ readings  -> offset+scale:  least-squares line  corrected = scale*camera + offset

Honest scope: the public datasets are cross-sectional (one image per person), so this is
validated as a mechanism / population-offset correction; true longitudinal per-person
validation awaits the Munich (and ongoing) repeated-measures data.
"""

from __future__ import annotations

import numpy as np

# Demo-UX blend weight: how much the (true) device reading counts vs the coarse camera estimate.
DEFAULT_DEVICE_WEIGHT = 0.9


def blend_device_camera(device_hb, camera_hb, device_weight: float = DEFAULT_DEVICE_WEIGHT) -> float:
    """DEMO-UX blend of the device reading and the camera estimate -- NOT a clinical accuracy
    gain. The device reading IS the true measurement, so weighting in the coarse camera
    estimate slightly REDUCES accuracy; this exists only so the camera visibly "contributes"
    to the shown post-device number instead of being fully overridden.

        final = w * device + (1 - w) * camera,   w clamped to [0, 1]
    """
    w = min(1.0, max(0.0, float(device_weight)))
    return w * float(device_hb) + (1.0 - w) * float(camera_hb)


def fit_personal_calibration(true_hb, camera_hb) -> dict:
    """Fit a per-person correction mapping camera estimates onto device-true Hb."""
    true = np.atleast_1d(np.asarray(true_hb, dtype=float))
    cam = np.atleast_1d(np.asarray(camera_hb, dtype=float))
    if true.size != cam.size:
        raise ValueError(f"true_hb and camera_hb must match in length ({true.size} vs {cam.size})")

    if true.size == 1:
        return {"mode": "offset", "offset": float(true[0] - cam[0]), "scale": 1.0, "n": 1}

    design = np.vstack([cam, np.ones_like(cam)]).T
    scale, offset = np.linalg.lstsq(design, true, rcond=None)[0]
    return {"mode": "offset_scale", "offset": float(offset), "scale": float(scale), "n": int(true.size)}


def apply_calibration(camera_hb, calibration: dict):
    """Apply a fitted calibration to a camera Hb estimate (scalar or array)."""
    cam = np.asarray(camera_hb, dtype=float)
    corrected = calibration["scale"] * cam + calibration["offset"]
    return float(corrected) if np.ndim(camera_hb) == 0 else corrected

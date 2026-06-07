"""Derive the binary anemic label from a hemoglobin value + demographics.

Uses the clinical Hb thresholds in :mod:`heal_anemia.schema`. This is a deliberate
simplification valid for our datasets (subjects are either < 5 years old — CP-AnemiC — or
adults — Eyes-defy/Munich); it does not implement the intermediate 5-14y WHO bands because
no source contains that age range. Unknown sex falls back to the *male* (higher) threshold,
which flags more borderline cases as anemic — consistent with the project's
minimize-false-negatives principle.
"""

from __future__ import annotations

import math
from typing import Optional

from heal_anemia import schema


def _is_missing(value) -> bool:
    if value is None:
        return True
    try:
        return math.isnan(float(value))
    except (TypeError, ValueError):
        return False


def age_in_years(age, age_unit: str = "years") -> float:
    years = float(age)
    if str(age_unit).strip().lower().startswith("month"):
        return years / 12.0
    return years


def clinical_threshold(sex, age, age_unit: str = "years") -> float:
    """The Hb cutoff (g/dL) below which a person is anemic, given age/sex."""
    if age is not None and not _is_missing(age) and age_in_years(age, age_unit) <= schema.PEDIATRIC_AGE_MAX_YEARS:
        return schema.HB_THRESHOLD_PEDIATRIC
    is_female = str(sex).strip().upper().startswith("F")
    return schema.HB_THRESHOLD_ADULT_FEMALE if is_female else schema.HB_THRESHOLD_ADULT_MALE


def derive_anemic_label(hb, sex, age, age_unit: str = "years") -> Optional[int]:
    """Return 1 (anemic), 0 (not anemic), or None if Hb is missing."""
    if _is_missing(hb):
        return None
    return int(float(hb) < clinical_threshold(sex, age, age_unit))

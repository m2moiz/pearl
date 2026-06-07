"""Feature pipeline: normalization, ROI handling, and a*/EI + color feature extraction.

Step 4 (normalization) is implemented; ROI handling (Step 5) and feature extraction
(Step 6) extend this package.
"""

from heal_anemia.features.normalization import (
    card_normalize,
    gray_world,
    normalize,
    shades_of_gray,
    white_means_from_bbox,
)
from heal_anemia.features.extract import (
    FEATURE_GROUPS,
    build_feature_table,
    demographic_features,
    extract_features,
    extract_row,
)
from heal_anemia.features.roi import RoiResult, get_roi, load_rgb

__all__ = [
    "card_normalize",
    "gray_world",
    "normalize",
    "shades_of_gray",
    "white_means_from_bbox",
    "RoiResult",
    "get_roi",
    "load_rgb",
    "FEATURE_GROUPS",
    "build_feature_table",
    "demographic_features",
    "extract_features",
    "extract_row",
]

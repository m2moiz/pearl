"""Canonical data schema for the heal Tier-1 anemia screening pipeline.

Every dataset adapter (CP-AnemiC, Eyes-defy, Munich) maps its raw files onto the single
unified schema defined here, so downstream code (features, models, evaluation) never needs
to know which source a row came from — *except* via the ``source_dataset`` column, which is
deliberately retained as the leave-one-dataset-out (LODO) grouping key.
"""

from __future__ import annotations

# --- Canonical columns -------------------------------------------------------
# One row == one eye image.
CANONICAL_COLUMNS = [
    "image_path",      # path to the image file
    "source_dataset",  # 'cp_anemic' | 'eyes_defy' | 'munich'  (LODO grouping key)
    "Hb_value_g_dL",   # laboratory/device hemoglobin in g/dL (float)
    "age",             # numeric age in `age_unit`
    "age_unit",        # 'years' | 'months'
    "sex",             # 'M' | 'F'
    "ethnicity",       # e.g. 'ghanaian', 'italian', 'indian', ...
    "anemic_label",    # 1 = anemic, 0 = not anemic (derived from Hb when absent)
    "has_card",        # bool: is a color-reference card in frame?
    "roi_type",        # 'full_image' | 'mask' | 'bbox'
    "mask_path",       # path to ROI mask (eyes_defy) or None
    "subject_id",      # source-local subject/folder id (grouping / calibration)
]

# --- Source identifiers ------------------------------------------------------
SOURCE_CP_ANEMIC = "cp_anemic"
SOURCE_EYES_DEFY = "eyes_defy"
SOURCE_MUNICH = "munich"

# --- ROI types ---------------------------------------------------------------
ROI_FULL_IMAGE = "full_image"
ROI_MASK = "mask"
ROI_BBOX = "bbox"

# --- WHO / clinical anemia thresholds (Hb, g/dL) -----------------------------
# NOTE: these are *hemoglobin* thresholds, not image-feature thresholds. Any a*/EI
# threshold must be derived via ROC on labeled data and is camera/lighting dependent
# (see PLAN.md steps 7/9); personal calibration then adapts it per person.
HB_THRESHOLD_PEDIATRIC = 11.0      # 6-59 months (CP-AnemiC)
HB_THRESHOLD_ADULT_MALE = 13.0     # WHO adult men
HB_THRESHOLD_ADULT_FEMALE = 12.0   # WHO adult women
PEDIATRIC_AGE_MAX_YEARS = 5.0      # ages below this use the pediatric threshold

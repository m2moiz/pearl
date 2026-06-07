"""Scaffold smoke tests: confirm the package imports and the schema is well-formed."""

import heal_anemia
from heal_anemia import schema


def test_package_version():
    assert heal_anemia.__version__ == "0.1.0"


def test_canonical_columns_unique_and_complete():
    cols = schema.CANONICAL_COLUMNS
    assert len(cols) == len(set(cols)), "duplicate column names in schema"
    for required in ("image_path", "source_dataset", "Hb_value_g_dL", "anemic_label"):
        assert required in cols


def test_thresholds_ordered():
    # men's cutoff is higher than women's, both above pediatric
    assert (
        schema.HB_THRESHOLD_ADULT_MALE
        > schema.HB_THRESHOLD_ADULT_FEMALE
        > schema.HB_THRESHOLD_PEDIATRIC
    )

"""Tests for the unified data layer (Step 3): anemia-label derivation + per-source
adapters + the combined loader. Uses tiny synthetic fixtures so the suite is portable
(does not depend on the multi-hundred-image real datasets being present)."""

from __future__ import annotations

from pathlib import Path

import pandas as pd
import pytest
from PIL import Image

from heal_anemia import schema
from heal_anemia.dataio import (
    derive_anemic_label,
    load_cp_anemic,
    load_dataset,
    load_eyes_defy,
    load_munich,
)


# --------------------------------------------------------------------------- #
# fixtures
# --------------------------------------------------------------------------- #
def _png(path: Path, color=(120, 80, 80)) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.new("RGB", (8, 8), color).save(path)


def _cp_anemic_dir(tmp: Path) -> Path:
    root = tmp / "cp_anemic"
    ext = root / "extracted"
    _png(ext / "Anemic" / "Image_001.png")
    _png(ext / "Non-anemic" / "Image_003.png")
    df = pd.DataFrame(
        {
            "IMAGE_ID": ["Image_001", "Image_003"],
            "HB_LEVEL": [9.8, 11.1],
            "Severity": ["Moderate", "Non-Anemic"],
            "Age(Months)": [6, 24],
            "GENDER": ["Female", "Female"],
            "REMARK": ["Anemic", "Non-anemic"],
            "COUNTRY": ["Ghana", "Ghana"],
        }
    )
    df.to_excel(ext / "Anemia_Data_Collection_Sheet.xlsx", index=False)
    return root


def _eyes_defy_dir(tmp: Path) -> Path:
    """Mirror the REAL Eyes-defy layout: Italy/India dirs with numbered subject folders,
    spreadsheets (Italy.xlsx / India.xlsx, sheet 'Foglio1') with columns
    Number/Hgb/Gender/Age/Note, and masks named
    <base>_palpebral.png / <base>_forniceal.png / <base>_forniceal_palpebral.png."""
    root = tmp / "eyes_defy"

    def subject(nation: str, num: int, base: str, combined: bool = True, forniceal: bool = True):
        folder = root / nation / str(num)
        _png(folder / f"{base}.jpg")
        _png(folder / f"{base}_palpebral.png")
        if forniceal:
            _png(folder / f"{base}_forniceal.png")
        if combined:
            _png(folder / f"{base}_forniceal_palpebral.png")  # combined (real token order)

    subject("Italy", 1, "T_01")
    subject("India", 1, "I_01")
    subject("Italy", 93, "T_93")  # spreadsheet row has no Hgb -> dropped
    subject("Italy", 5, "T_05", combined=False, forniceal=False)  # forniceal not visible

    pd.DataFrame(
        {
            "Number": [1, 93, 5],
            "Hgb": [14.0, None, 9.0],
            "Gender": ["M", "M", "F"],
            "Age": [30, 40, 55],
            "Note": [None, None, "Forniceal conjunctiva not visible"],
        }
    ).to_excel(root / "Italy" / "Italy.xlsx", index=False)
    pd.DataFrame(
        {"Number": [1], "Hgb": [10.0], "Gender": ["F"], "Age": [25], "Note": [None]}
    ).to_excel(root / "India" / "India.xlsx", index=False)
    return root


def _munich_dir(tmp: Path, with_data: bool) -> Path:
    root = tmp / "munich"
    root.mkdir(parents=True, exist_ok=True)
    if with_data:
        _png(root / "images" / "p001.jpg")
        pd.DataFrame(
            {
                "image_path": ["images/p001.jpg"],
                "Hb_value_g_dL": [11.5],
                "age": [28],
                "sex": ["F"],
                "ethnicity": ["chinese"],
            }
        ).to_csv(root / "munich.csv", index=False)
    return root


# --------------------------------------------------------------------------- #
# derive_anemic_label
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize(
    "hb, sex, age, unit, expected",
    [
        (9.8, "F", 6, "months", 1),    # pediatric anemic (<11)
        (11.1, "F", 24, "months", 0),  # pediatric not anemic
        (12.5, "M", 30, "years", 1),   # adult male anemic (<13)
        (12.5, "F", 30, "years", 0),   # adult female not anemic (>=12)
        (13.0, "M", 30, "years", 0),   # boundary: exactly 13 not anemic
        (11.9, "F", 30, "years", 1),   # adult female anemic (<12)
        (12.4, "M", 60, "months", 0),  # 60 months = pediatric boundary -> threshold 11
    ],
)
def test_derive_anemic_label(hb, sex, age, unit, expected):
    assert derive_anemic_label(hb, sex, age, unit) == expected


def test_derive_anemic_label_missing_hb_returns_none():
    assert derive_anemic_label(None, "F", 30, "years") is None
    assert derive_anemic_label(float("nan"), "M", 30, "years") is None


# --------------------------------------------------------------------------- #
# CP-AnemiC adapter
# --------------------------------------------------------------------------- #
def test_load_cp_anemic_schema_and_values(tmp_path):
    df = load_cp_anemic(_cp_anemic_dir(tmp_path))
    assert list(df.columns) == schema.CANONICAL_COLUMNS
    assert len(df) == 2
    row = df.set_index("subject_id").loc["Image_001"]
    assert row["source_dataset"] == schema.SOURCE_CP_ANEMIC
    assert row["Hb_value_g_dL"] == 9.8
    assert row["anemic_label"] == 1
    assert row["sex"] == "F"
    assert row["age_unit"] == "months"
    assert row["has_card"] is False or row["has_card"] == False  # noqa: E712
    assert row["roi_type"] == schema.ROI_FULL_IMAGE
    assert Path(row["image_path"]).exists()
    assert row["ethnicity"] == "ghanaian"


def test_load_cp_anemic_prefers_remark_over_derived(tmp_path):
    # CP-AnemiC carries its own ground-truth REMARK label; the adapter must use it
    # rather than re-deriving (which is reserved for sources without a native label).
    root = tmp_path / "cp_anemic"
    ext = root / "extracted"
    _png(ext / "Non-anemic" / "Image_060.png")
    pd.DataFrame(
        {
            "IMAGE_ID": ["Image_060"],
            "HB_LEVEL": [12.4],
            "Severity": ["Non-Anemic"],
            "Age(Months)": [60],
            "GENDER": ["Male"],
            "REMARK": ["Non-anemic"],
            "COUNTRY": ["Ghana"],
        }
    ).to_excel(ext / "Anemia_Data_Collection_Sheet.xlsx", index=False)
    df = load_cp_anemic(root).set_index("subject_id")
    assert df.loc["Image_060", "anemic_label"] == 0


# --------------------------------------------------------------------------- #
# Eyes-defy adapter
# --------------------------------------------------------------------------- #
def test_load_eyes_defy_drops_missing_hb_and_sets_mask(tmp_path):
    df = load_eyes_defy(_eyes_defy_dir(tmp_path))
    assert list(df.columns) == schema.CANONICAL_COLUMNS
    assert len(df) == 3  # patient 93 (no Hgb) dropped
    assert set(df["ethnicity"]) == {"italian", "indian"}
    assert "italian_93" not in set(df["subject_id"])
    for _, row in df.iterrows():
        assert row["roi_type"] == schema.ROI_MASK
        assert row["mask_path"] and Path(row["mask_path"]).exists()
    indian = df[df["ethnicity"] == "indian"].iloc[0]
    assert indian["anemic_label"] == 1  # Hgb 10, female -> anemic


def test_load_eyes_defy_combined_mask_default(tmp_path):
    df = load_eyes_defy(_eyes_defy_dir(tmp_path)).set_index("subject_id")
    name = Path(df.loc["italian_1", "mask_path"]).name.lower()
    assert "palpebral" in name and "forniceal" in name  # combined, any token order


def test_load_eyes_defy_mask_fallback_when_no_combined(tmp_path):
    df = load_eyes_defy(_eyes_defy_dir(tmp_path)).set_index("subject_id")
    # subject 5 has only a palpebral mask -> combined default falls back to it
    name = Path(df.loc["italian_5", "mask_path"]).name.lower()
    assert "palpebral" in name and "forniceal" not in name


def test_load_eyes_defy_palpebral_region(tmp_path):
    df = load_eyes_defy(_eyes_defy_dir(tmp_path), region="palpebral").set_index("subject_id")
    name = Path(df.loc["italian_1", "mask_path"]).name.lower()
    assert "palpebral" in name and "forniceal" not in name


def test_load_eyes_defy_parses_comma_decimal_hgb(tmp_path):
    # Italian spreadsheets store Hgb with comma decimals (e.g. "15,4"); these are real
    # values and must parse, not be dropped as missing.
    root = tmp_path / "eyes_defy"
    folder = root / "Italy" / "7"
    _png(folder / "T_07.jpg")
    _png(folder / "T_07_forniceal_palpebral.png")
    pd.DataFrame(
        {"Number": [7], "Hgb": ["15,4"], "Gender": ["M"], "Age": [40], "Note": [None]}
    ).to_excel(root / "Italy" / "Italy.xlsx", index=False)
    df = load_eyes_defy(root)
    assert len(df) == 1
    assert abs(float(df.iloc[0]["Hb_value_g_dL"]) - 15.4) < 1e-9
    assert df.iloc[0]["anemic_label"] == 0  # 15.4 g/dL, male -> not anemic


# --------------------------------------------------------------------------- #
# Munich adapter
# --------------------------------------------------------------------------- #
def test_load_munich_empty_when_no_csv(tmp_path):
    df = load_munich(_munich_dir(tmp_path, with_data=False))
    assert list(df.columns) == schema.CANONICAL_COLUMNS
    assert len(df) == 0


def test_load_munich_with_data(tmp_path):
    df = load_munich(_munich_dir(tmp_path, with_data=True))
    assert len(df) == 1
    row = df.iloc[0]
    assert row["has_card"] is True or row["has_card"] == True  # noqa: E712
    assert row["roi_type"] == schema.ROI_BBOX
    assert row["source_dataset"] == schema.SOURCE_MUNICH
    assert Path(row["image_path"]).exists()


# --------------------------------------------------------------------------- #
# combined loader
# --------------------------------------------------------------------------- #
def test_load_dataset_concatenates_present_sources(tmp_path):
    data_root = tmp_path / "data"
    raw = data_root / "raw"
    # build all three under raw/
    _cp_anemic_dir(raw)
    _eyes_defy_dir(raw)
    _munich_dir(raw, with_data=True)
    df = load_dataset(data_root)
    assert list(df.columns) == schema.CANONICAL_COLUMNS
    assert set(df["source_dataset"]) == {
        schema.SOURCE_CP_ANEMIC,
        schema.SOURCE_EYES_DEFY,
        schema.SOURCE_MUNICH,
    }
    # 2 cp + 3 eyes (patient 93 dropped) + 1 munich
    assert len(df) == 6


def test_load_dataset_skips_absent_sources(tmp_path):
    data_root = tmp_path / "data"
    _cp_anemic_dir(data_root / "raw")  # only cp-anemic present
    df = load_dataset(data_root)
    assert set(df["source_dataset"]) == {schema.SOURCE_CP_ANEMIC}
    assert len(df) == 2

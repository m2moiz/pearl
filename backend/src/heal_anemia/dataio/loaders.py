"""Per-source dataset adapters + the unified loader.

Each adapter maps one raw dataset onto the canonical schema
(:data:`heal_anemia.schema.CANONICAL_COLUMNS`). Adapters are intentionally tolerant of
missing data (they return an empty, correctly-typed frame when their source is absent) so
that a partial manifest can be built before every dataset has arrived.

Column detection in the Eyes-defy and Munich adapters is fuzzy (case-insensitive
substring match) because their exact spreadsheet headers are confirmed only at download
time — run ``scripts/inventory_eyes_defy.py`` to print the real columns and adjust the
match keys here if needed.
"""

from __future__ import annotations

from pathlib import Path
from typing import Iterable, Optional

import pandas as pd

from heal_anemia import schema
from heal_anemia.dataio.labels import derive_anemic_label

DATA_ROOT = Path(__file__).resolve().parents[3] / "data"


# --------------------------------------------------------------------------- #
# small helpers
# --------------------------------------------------------------------------- #
def _empty() -> pd.DataFrame:
    return pd.DataFrame({c: pd.Series(dtype="object") for c in schema.CANONICAL_COLUMNS})


def _frame(rows: list[dict]) -> pd.DataFrame:
    if not rows:
        return _empty()
    return pd.DataFrame(rows, columns=schema.CANONICAL_COLUMNS)


def _norm_sex(value) -> Optional[str]:
    if value is None or (isinstance(value, float) and pd.isna(value)):
        return None
    s = str(value).strip().upper()
    if not s or s == "NAN":
        return None
    if s.startswith("F"):
        return "F"
    if s.startswith("M"):
        return "M"
    return None


def _num(value) -> Optional[float]:
    if value is None:
        return None
    if isinstance(value, str):
        # Handle Italian comma decimals (e.g. "15,4") and non-numeric placeholders ("_").
        s = value.strip().replace(",", ".")
        try:
            return float(s)
        except ValueError:
            return None
    if pd.isna(value):
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _find_col(columns: Iterable, *keys: str):
    lowered = {str(c).strip().lower(): c for c in columns}
    for key in keys:
        for low, original in lowered.items():
            if key in low:
                return original
    return None


# --------------------------------------------------------------------------- #
# CP-AnemiC  (pre-cropped conjunctiva ROIs; label sheet has Hb/age/gender/remark)
# --------------------------------------------------------------------------- #
def _cp_label_from_remark(remark) -> Optional[int]:
    """CP-AnemiC ships its own clinical anemic/non-anemic label in the REMARK column;
    prefer it over re-derivation (the published benchmark is scored against it)."""
    if remark is None or pd.isna(remark):
        return None
    s = str(remark).strip().lower().replace(" ", "-")
    if s == "anemic":
        return 1
    if s in ("non-anemic", "nonanemic", "not-anemic", "normal"):
        return 0
    return None


def load_cp_anemic(cp_dir) -> pd.DataFrame:
    ext = Path(cp_dir) / "extracted"
    sheet = ext / "Anemia_Data_Collection_Sheet.xlsx"
    if not sheet.exists():
        return _empty()
    meta = pd.read_excel(sheet)
    pngs = {p.stem: p for p in ext.rglob("*.png")}
    rows = []
    for _, r in meta.iterrows():
        image_id = str(r["IMAGE_ID"]).strip()
        image = pngs.get(image_id)
        if image is None:
            continue
        hb = _num(r["HB_LEVEL"])
        age = _num(r["Age(Months)"])
        sex = _norm_sex(r["GENDER"])
        label = _cp_label_from_remark(r.get("REMARK"))
        if label is None:
            label = derive_anemic_label(hb, sex, age, "months")
        rows.append(
            {
                "image_path": str(image),
                "source_dataset": schema.SOURCE_CP_ANEMIC,
                "Hb_value_g_dL": hb,
                "age": age,
                "age_unit": "months",
                "sex": sex,
                "ethnicity": "ghanaian",
                "anemic_label": label,
                "has_card": False,
                "roi_type": schema.ROI_FULL_IMAGE,
                "mask_path": None,
                "subject_id": image_id,
            }
        )
    return _frame(rows)


# --------------------------------------------------------------------------- #
# Eyes-defy  (full eye images + provided conjunctiva masks; Italy/India xlsx)
# --------------------------------------------------------------------------- #
def _eyes_nation(xlsx_stem: str):
    name = xlsx_stem.lower()
    if "ital" in name:
        return "italian", "ital"
    if "indi" in name:
        return "indian", "indi"
    return None, None


def _find_subject_folder(root: Path, sid: str, nation_key: str) -> Optional[Path]:
    candidates = [d for d in root.rglob("*") if d.is_dir() and d.name == sid]
    if not candidates:
        return None
    for d in candidates:
        if nation_key in str(d).lower():
            return d
    return candidates[0]


def _original_image(folder: Path) -> Optional[Path]:
    for pattern in ("*.jpg", "*.jpeg", "*.JPG", "*.JPEG"):
        found = sorted(folder.glob(pattern))
        if found:
            return found[0]
    return None


def _mask_for_region(folder: Path, region: str) -> Optional[Path]:
    """Pick the ROI mask for the requested region, falling back gracefully when it is
    absent (6 Eyes-defy subjects lack a forniceal/combined mask). Mask filenames look like
    <base>_palpebral.png / <base>_forniceal.png / <base>_forniceal_palpebral.png (the
    combined mask can list the tokens in either order)."""
    pngs = sorted(folder.glob("*.png"))

    def has(p: Path, token: str) -> bool:
        return token in p.name.lower()

    combined = [p for p in pngs if has(p, "palpebral") and has(p, "forniceal")]
    palpebral = [p for p in pngs if has(p, "palpebral") and not has(p, "forniceal")]
    forniceal = [p for p in pngs if has(p, "forniceal") and not has(p, "palpebral")]

    if region == "palpebral":
        order = [palpebral, combined, forniceal, pngs]
    elif region == "forniceal":
        order = [forniceal, combined, palpebral, pngs]
    else:  # combined (default)
        order = [combined, palpebral, forniceal, pngs]
    for group in order:
        if group:
            return group[0]
    return None


def load_eyes_defy(eyes_dir, region: str = "combined") -> pd.DataFrame:
    eyes_dir = Path(eyes_dir)
    xlsxs = sorted(eyes_dir.rglob("*.xlsx"))
    rows = []
    for xlsx in xlsxs:
        ethnicity, nation_key = _eyes_nation(xlsx.stem)
        if ethnicity is None:
            continue
        meta = pd.read_excel(xlsx)
        id_col = _find_col(meta.columns, "number", "folder", "subject", "patient", "id")
        hb_col = _find_col(meta.columns, "hgb", "hb", "hemoglob", "haemoglob")
        age_col = _find_col(meta.columns, "age")
        sex_col = _find_col(meta.columns, "sex", "gender")
        if id_col is None or hb_col is None:
            continue
        for _, r in meta.iterrows():
            sid_raw = r[id_col]
            if pd.isna(sid_raw):
                continue
            try:
                sid = str(int(float(sid_raw)))
            except (TypeError, ValueError):
                sid = str(sid_raw).strip()
            hb = _num(r[hb_col])
            if hb is None:  # drop missing-Hb subjects (e.g. patient 93)
                continue
            folder = _find_subject_folder(eyes_dir, sid, nation_key)
            if folder is None:
                continue
            image = _original_image(folder)
            if image is None:
                continue
            age = _num(r[age_col]) if age_col else None
            sex = _norm_sex(r[sex_col]) if sex_col else None
            mask = _mask_for_region(folder, region)
            rows.append(
                {
                    "image_path": str(image),
                    "source_dataset": schema.SOURCE_EYES_DEFY,
                    "Hb_value_g_dL": hb,
                    "age": age,
                    "age_unit": "years",
                    "sex": sex,
                    "ethnicity": ethnicity,
                    "anemic_label": derive_anemic_label(hb, sex, age, "years"),
                    "has_card": False,
                    "roi_type": schema.ROI_MASK,
                    "mask_path": str(mask) if mask else None,
                    "subject_id": f"{ethnicity}_{sid}",
                }
            )
    return _frame(rows)


# --------------------------------------------------------------------------- #
# Munich  (our own collection: phone + color card + device Hb; bbox ROI)
# --------------------------------------------------------------------------- #
def load_munich(munich_dir) -> pd.DataFrame:
    munich_dir = Path(munich_dir)
    csvs = sorted(munich_dir.glob("*.csv"))
    if not csvs:
        return _empty()
    meta = pd.read_csv(csvs[0])
    path_col = _find_col(meta.columns, "image_path", "image", "filename", "file", "path")
    hb_col = _find_col(meta.columns, "hgb", "hb", "hemoglob", "haemoglob")
    age_col = _find_col(meta.columns, "age")
    sex_col = _find_col(meta.columns, "sex", "gender")
    eth_col = _find_col(meta.columns, "ethnic")
    rows = []
    for i, r in meta.iterrows():
        rel = r[path_col] if path_col else None
        if rel is None or pd.isna(rel):
            continue
        hb = _num(r[hb_col]) if hb_col else None
        age = _num(r[age_col]) if age_col else None
        sex = _norm_sex(r[sex_col]) if sex_col else None
        eth = str(r[eth_col]).strip().lower() if eth_col and pd.notna(r[eth_col]) else None
        rows.append(
            {
                "image_path": str(munich_dir / str(rel)),
                "source_dataset": schema.SOURCE_MUNICH,
                "Hb_value_g_dL": hb,
                "age": age,
                "age_unit": "years",
                "sex": sex,
                "ethnicity": eth,
                "anemic_label": derive_anemic_label(hb, sex, age, "years"),
                "has_card": True,
                "roi_type": schema.ROI_BBOX,
                "mask_path": None,
                "subject_id": f"munich_{int(i):03d}",
            }
        )
    return _frame(rows)


# --------------------------------------------------------------------------- #
# unified loader + manifest
# --------------------------------------------------------------------------- #
def load_dataset(
    data_root=DATA_ROOT,
    sources: Iterable[str] = (schema.SOURCE_CP_ANEMIC, schema.SOURCE_EYES_DEFY, schema.SOURCE_MUNICH),
    region: str = "combined",
) -> pd.DataFrame:
    """Concatenate every requested source that is present. Absent sources are skipped."""
    raw = Path(data_root) / "raw"
    builders = {
        schema.SOURCE_CP_ANEMIC: lambda: load_cp_anemic(raw / "cp_anemic"),
        schema.SOURCE_EYES_DEFY: lambda: load_eyes_defy(raw / "eyes_defy", region=region),
        schema.SOURCE_MUNICH: lambda: load_munich(raw / "munich"),
    }
    frames = []
    for source in sources:
        builder = builders.get(source)
        if builder is None:
            continue
        df = builder()
        if len(df):
            frames.append(df)
    if not frames:
        return _empty()
    return pd.concat(frames, ignore_index=True)[schema.CANONICAL_COLUMNS]


def build_manifest(data_root=DATA_ROOT, out_path=None, region: str = "combined") -> pd.DataFrame:
    data_root = Path(data_root)
    df = load_dataset(data_root, region=region)
    out_path = Path(out_path) if out_path else data_root / "processed" / "manifest.csv"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    df.to_csv(out_path, index=False)
    return df

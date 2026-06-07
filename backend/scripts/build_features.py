"""Build the feature table (data/processed/features.csv) from the unified manifest.

Usage:
    uv run python scripts/build_features.py [normalize_method]
    (normalize_method default 'none'; e.g. 'gray_world', 'shades_of_gray')
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from heal_anemia.dataio import load_dataset  # noqa: E402
from heal_anemia.features import build_feature_table  # noqa: E402


def main() -> None:
    method = sys.argv[1] if len(sys.argv) > 1 else "none"
    manifest = load_dataset()
    table = build_feature_table(manifest, normalize_method=method)
    out = Path(__file__).resolve().parents[1] / "data" / "processed" / "features.csv"
    table.to_csv(out, index=False)

    skipped = table.attrs.get("skipped", [])
    print(f"normalize_method={method}")
    print(f"features rows: {len(table)} (manifest {len(manifest)}) | skipped: {len(skipped)}")
    if skipped:
        print("  skipped:", skipped[:10])
    print("by source:")
    print(table["source_dataset"].value_counts().to_string())
    non_feat = {"subject_id", "source_dataset", "Hb_value_g_dL", "anemic_label"}
    feat_cols = [c for c in table.columns if c not in non_feat]
    na = table[feat_cols].isna().sum()
    na = na[na > 0]
    print("features with NaNs:", na.to_dict() if len(na) else "none")
    print("wrote", out)


if __name__ == "__main__":
    main()

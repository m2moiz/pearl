"""Build the unified manifest (data/processed/manifest.csv) from all present sources.

Usage:
    uv run python scripts/build_manifest.py
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

# Make the src-layout package importable without relying on uv's (flaky) editable hook.
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from heal_anemia.dataio import build_manifest  # noqa: E402


def main() -> None:
    df = build_manifest()
    print(f"manifest rows: {len(df)}")
    if len(df):
        print("\nby source:")
        print(df["source_dataset"].value_counts().to_string())
        print("\nanemic_label (1=anemic):")
        print(df["anemic_label"].value_counts(dropna=False).to_string())
        print("\nsex:")
        print(df["sex"].value_counts(dropna=False).to_string())
        hb = df["Hb_value_g_dL"].astype(float)
        print(f"\nHb g/dL: min {hb.min():.1f} / mean {hb.mean():.2f} / max {hb.max():.1f}")
        missing_img = sum(not os.path.exists(p) for p in df["image_path"])
        print(f"image files missing on disk: {missing_img}")
    print("\nwrote data/processed/manifest.csv")


if __name__ == "__main__":
    main()

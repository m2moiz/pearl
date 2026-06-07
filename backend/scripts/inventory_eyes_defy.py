"""Validate & inventory the Eyes-defy-anemia dataset after manual download.

Eyes-defy is gated on IEEE DataPort; download it yourself (see
data/raw/eyes_defy/README_DOWNLOAD.md) and extract into data/raw/eyes_defy/, then run:

    uv run python scripts/inventory_eyes_defy.py

This prints the real spreadsheet columns and the folder/mask layout, which is what the
Eyes-defy adapter keys off. Run it once the data is in place to confirm the adapter
assumptions hold.
"""

from __future__ import annotations

from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parents[1] / "data" / "raw" / "eyes_defy"


def main() -> None:
    if not ROOT.exists() or not any(ROOT.iterdir()):
        print(f"NOT FOUND / empty: {ROOT}\nSee {ROOT}/README_DOWNLOAD.md")
        return

    xlsx = sorted(ROOT.rglob("*.xlsx"))
    print("xlsx files:", [str(p.relative_to(ROOT)) for p in xlsx] or "NONE")
    for p in xlsx:
        try:
            xl = pd.ExcelFile(p)
            for sheet in xl.sheet_names:
                df = xl.parse(sheet)
                print(f"\n[{p.name}::{sheet}] shape={df.shape}")
                print("columns:", list(df.columns))
                print(df.head(3).to_string())
        except Exception as exc:  # noqa: BLE001 - inventory script, report and continue
            print("could not read", p, "->", exc)

    imgs = [p for ext in ("*.jpg", "*.jpeg", "*.JPG") for p in ROOT.rglob(ext)]
    all_png = list(ROOT.rglob("*.png"))
    # combined mask = both tokens present, in either order (real files use
    # '..._forniceal_palpebral.png')
    combined = [p for p in all_png if "palpebral" in p.name.lower() and "forniceal" in p.name.lower()]
    print(f"\nimages (jpg): {len(imgs)}")
    print(f"combined masks (both tokens, any order): {len(combined)}")
    print(f"all png (masks): {len(all_png)}")

    print("\nsample subject folders:")
    subdirs = sorted(d for d in ROOT.rglob("*") if d.is_dir())
    for d in subdirs[:6]:
        names = [f.name for f in list(d.iterdir())[:8]]
        print(" ", d.relative_to(ROOT), "->", names)


if __name__ == "__main__":
    main()

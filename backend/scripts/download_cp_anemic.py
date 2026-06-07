"""Download the CP-AnemiC conjunctiva anemia dataset from Mendeley Data.

Public, CC BY 4.0. DOI 10.17632/m53vz6b7fx.1 — no authentication required.
Idempotent: skips download/extract if already present.

Usage:
    uv run python scripts/download_cp_anemic.py
"""

from __future__ import annotations

import subprocess
from pathlib import Path

import requests

DATASET_ID = "m53vz6b7fx"
VERSION = 1
RAW_DIR = Path(__file__).resolve().parents[1] / "data" / "raw" / "cp_anemic"
EXTRACTED = RAW_DIR / "extracted"
API = (
    f"https://data.mendeley.com/public-api/datasets/{DATASET_ID}"
    f"/files?folder_id=root&version={VERSION}"
)
SENTINEL = EXTRACTED / "Anemia_Data_Collection_Sheet.xlsx"


def _run(cmd: list[str]) -> bool:
    try:
        return subprocess.run(cmd, capture_output=True).returncode == 0
    except FileNotFoundError:
        return False


def extract(archive: Path, out: Path) -> str:
    out.mkdir(parents=True, exist_ok=True)
    # macOS libarchive (bsdtar) handles RAR v5; unar is the portable fallback.
    if _run(["bsdtar", "-xf", str(archive), "-C", str(out)]) and any(out.iterdir()):
        return "bsdtar"
    if _run(["unar", "-f", "-o", str(out), str(archive)]):
        return "unar"
    raise RuntimeError("No RAR extractor found. Install one: `brew install unar`.")


def main() -> None:
    if SENTINEL.exists():
        print(f"Already extracted at {EXTRACTED} — nothing to do.")
        return
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    resp = requests.get(API, timeout=30)
    resp.raise_for_status()
    for item in resp.json():
        name = item["filename"]
        url = item["content_details"]["download_url"]
        dest = RAW_DIR / name.replace(" ", "_")
        print(f"downloading {name} ({item['size'] / 1e6:.1f} MB) -> {dest.name}")
        with requests.get(url, stream=True, timeout=300) as r:
            r.raise_for_status()
            with dest.open("wb") as f:
                for chunk in r.iter_content(chunk_size=1 << 16):
                    f.write(chunk)
        if dest.suffix.lower() == ".rar":
            tool = extract(dest, EXTRACTED)
            print(f"extracted via {tool} -> {EXTRACTED}")
    print("done.")


if __name__ == "__main__":
    main()

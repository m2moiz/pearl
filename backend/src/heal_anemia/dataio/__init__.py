"""Data I/O: per-source adapters and the unified dataset loader.

The public surface maps each raw dataset (CP-AnemiC, Eyes-defy, Munich) onto the canonical
schema and concatenates them into a single manifest for the downstream pipeline.
"""

from heal_anemia.dataio.labels import age_in_years, derive_anemic_label
from heal_anemia.dataio.loaders import (
    DATA_ROOT,
    build_manifest,
    load_cp_anemic,
    load_dataset,
    load_eyes_defy,
    load_munich,
)

__all__ = [
    "DATA_ROOT",
    "age_in_years",
    "derive_anemic_label",
    "build_manifest",
    "load_cp_anemic",
    "load_dataset",
    "load_eyes_defy",
    "load_munich",
]

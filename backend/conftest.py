"""Make the src-layout package importable during tests regardless of the editable-install
state. uv's editable hook for src layouts has proven flaky in this environment, so we add
``src`` to sys.path explicitly here (pytest auto-loads this root conftest before tests)."""

import sys
from pathlib import Path

_ROOT = Path(__file__).resolve().parent
# src (the package) + repo root (so `import api.*` works in tests).
for _p in (str(_ROOT / "src"), str(_ROOT)):
    if _p not in sys.path:
        sys.path.insert(0, _p)

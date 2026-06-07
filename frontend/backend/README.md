# Demo backend (FastAPI)

Thin stub that mocks the camera-tier `predict()` and does real calibration math.
The frontend works **without** this running (it falls back to an identical
in-browser mock), but run it to exercise the real predict.js → HTTP path.

## Run

```bash
cd backend
uv venv && source .venv/bin/activate
uv pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

Health check: `curl localhost:8000/health` → `{"ok": true}`.

## Swap mock → real (one line)

In `main.py`, flip the marked import:

```python
from mock_predict import predict as _predict            # MOCK (today)
# from heal_anemia.inference import predict as _predict  # REAL (Claude 1)
```

Then make `~/Desktop/heal_anemia` importable (e.g. `uv pip install -e ../../heal_anemia`)
and delete the small mock-only scenario block in `/predict`. Nothing else — and no
frontend code — changes.

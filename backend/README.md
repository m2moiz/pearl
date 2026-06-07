# heal-anemia — Tier-1 non-invasive anemia screening

Engineered-feature pipeline that estimates hemoglobin (g/dL) and an anemic/not-anemic flag
from a photo of the lower palpebral conjunctiva, plus a per-person calibration to a true
device Hb reading. **Screening tool, not a diagnostic.** See [`PLAN.md`](PLAN.md) for the
full design, datasets, and evaluation protocol.

> **Location matters:** this project lives at `~/heal_anemia` (NOT `~/Desktop`). The Desktop
> is iCloud-synced, which repeatedly evicted `.venv`/data files mid-run (read timeouts,
> broken imports). Keep the repo (and its `.venv` + `data/`) outside iCloud-managed folders
> (Desktop/Documents). If you must keep it on the Desktop, exclude it from iCloud.

## Setup

```bash
# requires uv (https://docs.astral.sh/uv/)
uv sync --extra dev --extra dl   # .venv (Python 3.11) + engineered deps + torch (dl arm)
.venv/bin/python -m pytest -q    # run tests (use python -m to avoid stale console-script shebangs)
.venv/bin/python scripts/build_manifest.py     # -> data/processed/manifest.csv
.venv/bin/python scripts/build_features.py     # -> data/processed/features.csv
.venv/bin/python scripts/run_experiments.py    # cross-source experiment + select/persist model
.venv/bin/python scripts/cnn_arm.py            # CNN arm (frozen ResNet50 + ridge)
.venv/bin/python scripts/make_report.py        # report/report.md + figures
```

(`--extra dl` is optional — only needed for the CNN arm. The engineered core is torch-free.)

## Layout

```
src/heal_anemia/
  schema.py        # canonical row schema + clinical Hb thresholds
  dataio/          # per-source adapters + unified loader -> manifest.csv
  features/        # normalization, ROI handling, a*/EI + color feature extraction
  models/          # ridge / random forest / gradient boosting (reg + clf)
  calibration/     # per-person offset / offset+scale correction
  eval/            # metrics, Bland-Altman, cross-source generalization experiment
  inference/       # predict(image, age, sex, ethnicity) -> {Hb, flag, confidence}
data/raw/{cp_anemic,eyes_defy,munich}/   # inputs (gitignored)
data/processed/                          # manifest/features/experiment/cnn CSVs (gitignored)
models/            # persisted engineered_hb_model.joblib (gitignored)
report/            # report.md + figures (pitch deck)
notebooks/         # cnn_resnet50_colab.md (full fine-tune on Colab GPU)
scripts/           # download / build / experiment / cnn / report
tests/
```

## Two arms
- **Engineered (default, deployable):** a*/EI + colour/HSV → random forest. Interpretable,
  device-robust, calibratable; generalizes best across populations. Powers `predict()`.
- **CNN (comparison):** ResNet50 features + ridge. Higher in-domain ceiling and revives
  CP-AnemiC (texture), but overfits the domain more — see [`report/report.md`](report/report.md).

## Datasets

- **CP-AnemiC** — Mendeley `10.17632/m53vz6b7fx.1`, CC BY 4.0 (auto-downloaded by script).
- **Eyes-defy-anemia** — IEEE DataPort (subscription); drop into `data/raw/eyes_defy/`.
- **Munich** — collected at the event; drop CSV + images into `data/raw/munich/`.

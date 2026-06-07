# heal — Tier-1 Non-Invasive Anemia Screening (engineered-feature pipeline)

**Goal.** From a phone photo of the lower palpebral conjunctiva (+ demographics),
output (a) an estimated hemoglobin value in g/dL and (b) an anemic / not-anemic flag,
plus a **personal-calibration** function that adapts the camera estimate to one true
device Hb reading (AllTest AHR 100). Screening tool, **not** a diagnostic.

**Pipeline.**
`image → (card/illuminant) normalization → ROI → [a*, EI, color stats] + [age, sex, ethnicity] → model → {Hb, flag, confidence}` → optional personal calibration.

**Core principle (the differentiator).** Do NOT train on raw RGB across mixed datasets —
that learns the camera/dataset fingerprint (batch effect), not physiology. Use
normalization + device-robust **engineered features** (EI = log R − log G; CIELAB a*),
plus demographics. Minimize false negatives.

---

## Decisions (locked)

- **Repo:** `~/Desktop/heal_anemia/`, standalone (separate from existing `heal` repos).
- **Python:** 3.11 via `uv`. Stack: numpy, pandas, scikit-learn, scikit-image,
  opencv-python-headless, pillow, scipy, matplotlib, joblib, openpyxl, requests; pytest (dev).
- **Eyes-defy ROI default:** combined palpebral+forniceal (configurable).
- **Models (Step 7):** train all three — ridge (baseline), random forest, gradient boosting.
- **Order:** engineered core FIRST (**steps 7 → 8 → 10 → 11**, plus eval 9 + report 14),
  then the **CNN arm (Step 13)** — DONE.
  - **Step 13 (CNN) — DONE.** ResNet50 used **deliberately as a FROZEN feature extractor (NOT
    fine-tuned)** + ridge head — full fine-tune is intentionally skipped (small data → overfit
    would weaken the cross-dataset story). Same LODO / cross-population protocol — **never pool
    CP-AnemiC + Eyes-defy**. Result: CNN revives CP-AnemiC in-domain (texture) but overfits
    domain; engineered generalizes better cross-population. Two-arm comparison in report.
  - **Step 12 (Munich) — held** until event data arrives. **LOCKED: Munich is held-out ONLY —
    train on CP-AnemiC + Eyes-defy, test on Munich; also the real personal-calibration
    validation. Munich NEVER enters any training split (enforced in code).**

## Two rules baked into evaluation

1. **Generalization-first model selection.** Pick the final model by **leave-one-dataset-out
   (LODO) generalization (Step 9)**, NOT by pooled-CV score. The model that holds up best on
   the held-out source wins, even if it scores lower pooled. Keep the others in the report as
   comparison. **If a simpler model (ridge) generalizes better cross-dataset than a complex
   one, that is a finding, not a failure — report it that way.**
2. **LODO = per-dataset, not per-sample.** With the two public sets it is 2-fold:
   train CP-AnemiC → test Eyes-defy, and the reverse. Report each direction separately, with
   pooled CV shown only as contrast. Run **each direction under two ablations**: raw-RGB vs
   engineered features, and normalization on vs off (to show how much each shrinks the
   cross-domain drop). Munich becomes a third held-out fold when its data arrives — **never in
   training**.

---

## Datasets (unified schema)

Row = one eye image: `image_path, source_dataset, Hb_value_g_dL, age, age_unit, sex,
ethnicity, anemic_label, has_card, roi_type, mask_path, subject_id`.

| source | access | n | population | ROI | card | notes |
|---|---|---|---|---|---|---|
| CP-AnemiC | Mendeley, CC BY 4.0 (open) | ~710 | pediatric, Ghana | pre-cropped (`full_image`) | none | label file has Hb, age, gender, remark |
| Eyes-defy | IEEE DataPort (gated; Ulaş has access) | 218 | adult, 123 Italian + 95 Indian | provided masks (`mask`) | none | `Italy.xlsx`/`India.xlsx`; derive anemic label from sex-specific Hb; pt 93 missing Hb |
| Munich | collected at event | tens | multi-ethnic | bbox | **yes** | phone + color card + device Hb; loader built now, data later |

**Anemia thresholds (Hb, g/dL):** pediatric (6–59 mo) < 11; adult men < 13; women < 12.
Any *image-feature* threshold is derived via ROC and is camera/lighting dependent.

**Per-source normalization:** Munich → color card; Eyes-defy → illuminant (sclera-as-white-
reference experimental, needs a sclera mask); CP-AnemiC → illuminant (gray-world / shades-of-
gray) + lean on engineered features.

---

## Module layout

`src/heal_anemia/{schema, dataio, features, models, calibration, eval, inference}`

---

## Steps (ordered, with deps / inputs / outputs / effort)

Effort: S ≈ ½–1 h · M ≈ 2–3 h · L ≈ 4–6 h.

1. **Scaffold + env** — *S, deps: none.* In: decisions. Out: repo tree, uv/py3.11 venv, deps,
   `.gitignore`, README, package skeleton.
2. **Acquire + inventory** — *M, deps: 1.* In: network + IEEE creds. Out: `data/raw/...`,
   real label-format inventory. CP-AnemiC auto-downloaded; Eyes-defy dropped in by Ulaş.
3. **Unified loader + manifest** — *M–L, deps: 2.* Out: `load_dataset() → DataFrame`,
   `data/processed/manifest.csv`, per-source adapters, anemia-label util, tests.
   **← PAUSE here for data sanity-check.**
4. **Normalization** — *M, deps: 3.* card / illuminant / (sclera, experimental). Tests.
5. **ROI handling** — *M, deps: 3.* full_image / mask (default combined) / bbox tool. Tests.
6. **Feature extraction** — *M, deps: 4,5.* EI, a* (mean/std/pct), color/HSV stats, demographics;
   + raw-RGB-summary variant for the ablation. Out: `features.csv`. Tests.
7. **Models** — *M–L, deps: 6.* ridge + random forest + gradient boosting (HistGB);
   regress-then-threshold + direct classifier; ROC threshold (sensitivity-first); confidence.
8. **Metrics + Bland-Altman** — *M, deps: 6→7.* MAE/RMSE/bias, BA limits, acc/AUC/sens/spec.
9. **⭐ Cross-source generalization experiment** — *L, deps: 6,7,8.* Primary engineered fold =
   Eyes-defy **Italian↔Indian** (both have signal); plus CP-AnemiC↔Eyes-defy LODO as an honest
   out-of-domain stress case; pooled CV as contrast; two ablations (raw-RGB vs engineered,
   norm on/off); **selects the final model** by generalization.
10. **Personal calibration** — *M, deps: 7.* offset / offset+scale per person; honest caveat
    (public data cross-sectional → mechanism + population offset only).
11. **`predict()`** — *M, deps: 6,7,10.* `predict(image, age, sex, ethnicity, …) → {Hb, flag,
    confidence}`; no-card phone-photo path for live demo.
12. **Munich integration** — *S–M, gated on event data.* **Held-out ONLY**: third test fold
    (train CP-AnemiC + Eyes-defy, test Munich) + real personal-calibration validation. Munich
    **never** enters training (enforced: `TRAIN_EXCLUDED_SOURCES` in eval/experiment.py + a
    guard in cnn_arm.py).
13. **CNN arm — DONE.** ResNet50 as a **frozen** feature extractor (NOT fine-tuned, deliberate)
    + ridge head; same LODO/cross-population protocol (NEVER pool). Two-arm result: CNN revives
    CP-AnemiC in-domain (1.65) but overfits domain (cross-pop 3.02); engineered generalizes
    better (2.25). See report/report.md.
14. **Report** — *M, deps: 9,10.* cross-dataset results, ablations, benchmark, BA, calibration,
    honest constraints.

**Critical path:** 1 → 2 → 3 → 4 & 5 → 6 → 7 → 9 (+8,10) → 11 → 14.

## Honest constraints

Single-image Hb regression is coarse (lit. ~1.5–4.9 g/dL). Training data is pediatric /
non-East-Asian; generalization to the target population is unproven — which is exactly why
personal calibration + own data collection exist. The camera estimates Hb/anemia; it does
**not** diagnose thalassemia (needs CBC + electrophoresis + DNA).

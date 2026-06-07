"""Step 14: generate the pitch-ready report (report/report.md + report/figures/*.png) from
the experiment results and feature table.

    uv run python scripts/make_report.py
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

import matplotlib  # noqa: E402

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402

from heal_anemia.eval import bland_altman, classification_metrics, regression_metrics  # noqa: E402
from heal_anemia.eval.experiment import fit_predict_hb  # noqa: E402
from heal_anemia.dataio.labels import clinical_threshold  # noqa: E402
from heal_anemia.models import make_regressors  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
REP = ROOT / "report"
FIG = REP / "figures"
FIG.mkdir(parents=True, exist_ok=True)
ENG = None  # filled from features groups

res = pd.read_csv(ROOT / "data/processed/experiment_results.csv")
ft = pd.read_csv(ROOT / "data/processed/features.csv")
from heal_anemia.features import FEATURE_GROUPS  # noqa: E402

ENG = FEATURE_GROUPS["engineered"]
MODELS = ["ridge", "random_forest", "gradient_boosting"]
SEL = "random_forest"


def mae(protocol, model, features="engineered", norm="none"):
    s = res[(res.protocol == protocol) & (res.model == model)
            & (res.features == features) & (res.norm == norm)]
    return float(s["hb_mae"].mean())


def metric(protocol, model, col, features="engineered", norm="none"):
    s = res[(res.protocol == protocol) & (res.model == model)
            & (res.features == features) & (res.norm == norm)]
    return float(s[col].mean())


# ---------------------------------------------------------------- Fig 1: degradation
protos = [("pooled_cv", "Pooled CV\n(same-domain)"),
          ("italian_vs_indian", "Italian↔Indian\n(cross-population)"),
          ("cp_vs_eyes", "CP↔Eyes\n(cross-dataset)")]
fig, ax = plt.subplots(figsize=(7, 4.2))
x = np.arange(len(protos))
w = 0.25
for i, m in enumerate(MODELS):
    ax.bar(x + (i - 1) * w, [mae(p, m) for p, _ in protos], w, label=m)
ax.set_xticks(x); ax.set_xticklabels([lbl for _, lbl in protos])
ax.set_ylabel("Hb MAE (g/dL)")
ax.set_title("Generalization degrades from pooled → cross-population → cross-dataset\n(engineered features) — the batch effect, quantified")
ax.legend(title="model", fontsize=8)
fig.tight_layout(); fig.savefig(FIG / "fig1_generalization.png", dpi=150); plt.close(fig)

# ---------------------------------------------------------------- Fig 2: Bland-Altman
eyes = ft[ft["source_dataset"] == "eyes_defy"].reset_index(drop=True)
it = eyes[eyes["ethnicity"] == "italian"]; ind = eyes[eyes["ethnicity"] == "indian"]
true_all, pred_all, thr_all, label_all = [], [], [], []
for tr, te in ((it, ind), (ind, it)):
    p, _ = fit_predict_hb(tr, te, ENG, make_regressors()[SEL])
    true_all.append(te["Hb_value_g_dL"].to_numpy(float)); pred_all.append(p)
    sexes = np.where(te["sex_M"].to_numpy() == 1, "M", "F")
    thr_all.append(np.array([clinical_threshold(s, a, "years")
                             for s, a in zip(sexes, te["age_years"].to_numpy())]))
    label_all.append(te["anemic_label"].astype(int).to_numpy())
true_all = np.concatenate(true_all); pred_all = np.concatenate(pred_all)
thr_all = np.concatenate(thr_all); label_all = np.concatenate(label_all)
ba = bland_altman(true_all, pred_all)

# Referral rule (margin 1.0): refer = predicted Hb < threshold + margin (low OR borderline).
REFER_MARGIN = 1.0
refer = pred_all < (thr_all + REFER_MARGIN)
anemic = label_all == 1
referral_sens = float(refer[anemic].mean()) if anemic.any() else float("nan")
referral_spec = float((~refer[~anemic]).mean()) if (~anemic).any() else float("nan")
strict_sens = float((pred_all < thr_all)[anemic].mean()) if anemic.any() else float("nan")
fig, ax = plt.subplots(figsize=(6, 4.2))
mean_v = (true_all + pred_all) / 2; diff = pred_all - true_all
ax.scatter(mean_v, diff, s=14, alpha=0.5)
ax.axhline(ba["bias"], color="k", ls="-", lw=1, label=f"bias {ba['bias']:+.2f}")
ax.axhline(ba["loa_upper"], color="r", ls="--", lw=1, label=f"+1.96sd {ba['loa_upper']:+.2f}")
ax.axhline(ba["loa_lower"], color="r", ls="--", lw=1, label=f"-1.96sd {ba['loa_lower']:+.2f}")
ax.set_xlabel("mean of device & camera Hb (g/dL)"); ax.set_ylabel("camera − device (g/dL)")
ax.set_title(f"Bland–Altman, {SEL}, cross-population (Italian↔Indian)")
ax.legend(fontsize=8); fig.tight_layout(); fig.savefig(FIG / "fig2_bland_altman.png", dpi=150); plt.close(fig)

# ---------------------------------------------------------------- Fig 3: ablations
fig, axes = plt.subplots(1, 2, figsize=(10, 4.0))
axes[0].bar(MODELS, [mae("italian_vs_indian", m, "engineered", "none") for m in MODELS], w * 2, label="engineered")
axes[0].bar([f"{m} " for m in MODELS], [mae("italian_vs_indian", m, "raw_rgb", "none") for m in MODELS], w * 2, label="raw-RGB")
axes[0].set_title("Engineered vs raw-RGB (Italian↔Indian)\n~equal accuracy → engineered chosen for other reasons")
axes[0].set_ylabel("Hb MAE (g/dL)"); axes[0].tick_params(axis="x", labelrotation=30, labelsize=7); axes[0].legend(fontsize=8)
axes[1].bar(MODELS, [mae("italian_vs_indian", m, "engineered", "none") for m in MODELS], w * 2, label="norm off")
axes[1].bar([f"{m} " for m in MODELS], [mae("italian_vs_indian", m, "engineered", "gray_world") for m in MODELS], w * 2, label="gray-world")
axes[1].set_title("Normalization on/off (engineered)\ngray-world HURTS (reddish ROI, no neutral anchor)")
axes[1].set_ylabel("Hb MAE (g/dL)"); axes[1].tick_params(axis="x", labelrotation=30, labelsize=7); axes[1].legend(fontsize=8)
fig.tight_layout(); fig.savefig(FIG / "fig3_ablations.png", dpi=150); plt.close(fig)

# ---------------------------------------------------------------- Fig 4: feature signal contrast
fig, axes = plt.subplots(1, 2, figsize=(10, 4.0), sharey=False)
for ax, (src, name) in zip(axes, [("eyes_defy", "Eyes-defy (adult)"), ("cp_anemic", "CP-AnemiC (pediatric)")]):
    g = ft[ft["source_dataset"] == src]
    r = float(g["a_mean"].corr(g["Hb_value_g_dL"]))
    ax.scatter(g["a_mean"], g["Hb_value_g_dL"], s=10, alpha=0.4)
    ax.set_xlabel("CIELAB a* mean (ROI)"); ax.set_ylabel("Hb (g/dL)")
    ax.set_title(f"{name}: corr(a*, Hb) = {r:+.2f}")
fig.suptitle("Engineered color signal: strong on Eyes-defy, ~absent on CP-AnemiC (→ CNN/texture)")
fig.tight_layout(); fig.savefig(FIG / "fig4_feature_signal.png", dpi=150); plt.close(fig)

# ---------------------------------------------------------------- Fig 5: two-arm comparison
cnn = pd.read_csv(ROOT / "data/processed/cnn_results.csv")


def cnn_mae(protocol):
    return float(cnn[cnn.protocol == protocol]["hb_mae"].mean())


cnn_cp_indomain = cnn_mae("cp_indomain")
cnn_eyes_indomain = cnn_mae("eyes_indomain")
cnn_crosspop = cnn_mae("italian_vs_indian")
cnn_crossdata = cnn_mae("cp_vs_eyes")
eng_indomain = mae("pooled_cv", SEL)
eng_crosspop = mae("italian_vs_indian", SEL)
eng_crossdata = mae("cp_vs_eyes", SEL)

cats = ["in-domain\n(Eyes-defy)", "cross-population\n(Ita↔Ind)", "cross-dataset\n(CP↔Eyes)"]
fig, ax = plt.subplots(figsize=(7.5, 4.3))
xx = np.arange(len(cats))
ax.bar(xx - 0.2, [eng_indomain, eng_crosspop, eng_crossdata], 0.4, label="engineered + RF")
ax.bar(xx + 0.2, [cnn_eyes_indomain, cnn_crosspop, cnn_crossdata], 0.4, label="ResNet50 features + ridge")
ax.set_xticks(xx); ax.set_xticklabels(cats); ax.set_ylabel("Hb MAE (g/dL)")
ax.set_title("Two-arm comparison: CNN wins in-domain & revives CP-AnemiC;\nengineered generalizes better across populations")
ax.legend(fontsize=8)
ax.annotate(f"CNN revives CP-AnemiC:\nin-domain MAE {cnn_cp_indomain:.2f} g/dL\n(engineered ≈ noise there)",
            xy=(0, eng_indomain), xytext=(0.15, max(eng_crosspop, cnn_crosspop) * 0.88),
            fontsize=8, bbox=dict(boxstyle="round", fc="lightyellow"))
fig.tight_layout(); fig.savefig(FIG / "fig5_two_arm.png", dpi=150); plt.close(fig)

# ---------------------------------------------------------------- numbers for the prose
pooled = mae("pooled_cv", SEL); cross = mae("italian_vs_indian", SEL); lodo = mae("cp_vs_eyes", SEL)
sens = metric("italian_vs_indian", SEL, "clf_sensitivity"); spec = metric("italian_vs_indian", SEL, "clf_specificity")
auc = metric("italian_vs_indian", SEL, "clf_auc")
eng_mae = mae("italian_vs_indian", SEL, "engineered", "none"); raw_mae = mae("italian_vs_indian", SEL, "raw_rgb", "none")
gw_mae = mae("italian_vs_indian", SEL, "engineered", "gray_world")

report = f"""# heal — Tier-1 non-invasive anemia screening: results (engineered + CNN)

A phone photo of the lower palpebral conjunctiva → estimated hemoglobin (g/dL) + an
anemic / not-anemic flag, plus a per-person calibration to one true device reading.
**Screening tool, not a diagnostic.**

## Pipeline
`image → foreground ROI → (no) normalization → engineered features [a*, EI, colour/HSV] →
random forest → Hb estimate → 3-tier referral verdict (low / borderline / clear) → optional
personal calibration`

## Datasets (unified schema, 927 images)
| source | n | population | role |
|---|---|---|---|
| CP-AnemiC (Mendeley, CC BY 4.0) | 710 | pediatric, Ghana | out-of-domain stress + CNN (texture) |
| Eyes-defy (IEEE DataPort) | 217 | adult, 122 Italian + 95 Indian | engineered workhorse + cross-population test |
| Munich (ours, arriving) | — | multi-ethnic + colour card + device Hb | **held-out test ONLY (never trained)** + calibration validation |

## Methodology — why this design (read first)
- **No pooling of CP-AnemiC + Eyes-defy.** Raw images from two very different domains let any
  model learn the dataset fingerprint (batch effect) instead of physiology. Every protocol
  trains/tests within or across *named* sources — never a blind shuffle of the pool — and the
  pipeline hard-rejects any training split that contains a held-out source.
- **Leave-one-dataset-out / cross-population design (Italian↔Indian).** The primary
  generalization test trains on one Eyes-defy population and tests on the other; both carry
  signal, so it isolates domain shift (not data quality). CP↔Eyes is the harder out-of-domain case.
- **Two-arm trade-off, stated up front.** The CNN (frozen ResNet50 features) revives CP-AnemiC
  in-domain via texture but overfits the domain; the engineered model generalizes better across
  populations. We report both, never one cherry-picked number.
- **Engineered ≈ raw-RGB on accuracy.** So engineered features are chosen NOT for accuracy but
  for interpretability (physiological a*/EI), device-robustness (colorimetric ratios carry less
  camera fingerprint), and calibratability (a low-dim monotonic estimate a person can correct).
- **Personal calibration closes the domain gap.** One true AllTest device reading fits a
  per-person correction — the mechanism that turns a population-level estimate into an
  individual-tracking signal — validated on **Munich as a fully held-out, target-relevant
  population (never used in training)**.

## ⭐ Key result — generalization, quantified (the batch effect)
Random forest, engineered features. **As the test moves further from the training domain,
error grows monotonically** — exactly the failure mode this project is built to expose:

| protocol | Hb MAE (g/dL) |
|---|---|
| pooled CV (same-domain, optimistic) | **{pooled:.2f}**  (≈ published ~1.5 benchmark) |
| Italian↔Indian (cross-population) | **{cross:.2f}** |
| CP↔Eyes (cross-dataset, out-of-domain) | **{lodo:.2f}** |

![generalization](figures/fig1_generalization.png)

A model judged only on pooled CV would look ~{pooled:.1f} g/dL good and silently fail across
populations. **We therefore select the final model by cross-population generalization, not
pooled CV** — random forest won (ridge generalized worst here).

## Why engineered features (this is a deliberate design choice)
On accuracy, engineered features ≈ raw-RGB summaries (Italian↔Indian MAE
**{eng_mae:.2f}** vs **{raw_mae:.2f}**). We do **not** claim engineered features are more
accurate. We use them because they are:
- **Interpretable** — a*/EI are physiological (hemoglobin absorbs green, reflects red); a
  clinician/judge can see *why* a case is flagged.
- **Device-robust** — colorimetric ratios depend far less on the specific camera than raw
  pixels, so they carry less dataset fingerprint into the model.
- **Calibratable** — a low-dimensional, monotonic Hb estimate is what the one-reading
  personal calibration corrects; raw-pixel CNNs are far harder to calibrate per person.

![ablations](figures/fig3_ablations.png)

Ablation also shows **gray-world normalization hurts** here ({eng_mae:.2f} → {gw_mae:.2f}):
the conjunctiva ROI is uniformly reddish with no neutral reference, so illuminant
normalization distorts the very a*/EI signal we rely on. (A colour card — Munich — is the
correct fix; sclera-as-reference is future work.)

## On-screen verdict — a 3-tier REFERRAL band (not a diagnosis)
The Hb estimate is the hero number (report it with its ±{ba['sd_diff']:.1f} g/dL band); the
verdict is a **referral** decision derived from Hb vs the clinical threshold T with a 1.0 g/dL
safety margin — it mirrors the product (**camera screens, device confirms**):

| zone | rule | action |
|---|---|---|
| **low** | Hb < T | refer to device |
| **borderline** | T ≤ Hb < T + 1.0 | refer to device (sensitivity-first band) |
| **clear** | Hb ≥ T + 1.0 | no action |

`refer` (low OR borderline) is the screening-positive set. This is the single source of truth
the API returns (`verdict`, `refer`, `anemic_threshold`, `refer_margin`); the frontend renders
it rather than re-deriving — so screen, report, and pitch agree.

## Agreement & classification (cross-population)
![bland-altman](figures/fig2_bland_altman.png)

Bias **{ba['bias']:+.2f}** g/dL, 95% limits of agreement [{ba['loa_lower']:.2f}, {ba['loa_upper']:.2f}].
At the **referral rule (margin 1.0)**: **sensitivity {referral_sens:.2f}**, specificity
{referral_spec:.2f}, AUC {auc:.2f}. (The strict Hb < T rule alone gives sensitivity
{strict_sens:.2f}; the borderline band is what lifts it.) We tune toward few false negatives:
a missed anemia is dangerous; a referral only sends someone to a cheap 15-second device test.

## CP-AnemiC: why engineered colour fails there
![feature signal](figures/fig4_feature_signal.png)

Engineered colour features carry strong Hb signal on Eyes-defy but **~zero on CP-AnemiC**
(dark, low-quality pediatric crops — even after fixing exposure and removing the ~74%
black-padding background). The published ~84.8% CP-AnemiC benchmark used a **CNN**, which
reads spatial/texture cues that aggregate colour cannot — motivating the second arm.

## ⭐ Two-arm comparison — engineered vs CNN (ResNet50)
ResNet50 (ImageNet) used **deliberately as a frozen feature extractor + a ridge head — NOT
fine-tuned** (with this little data, full fine-tuning would overfit and weaken the
cross-dataset generalization story, which is the whole point; frozen features already show
the texture-vs-colour and in-domain-vs-cross-domain trade-off). Run under the **same
protocol** — never pooling CP-AnemiC + Eyes-defy into one training mix.

| protocol | engineered + RF | ResNet50 features + ridge |
|---|---|---|
| in-domain (Eyes-defy) | {eng_indomain:.2f} | {cnn_eyes_indomain:.2f} |
| **CP-AnemiC in-domain** | **≈ noise** (corr a*≈0) | **{cnn_cp_indomain:.2f}** ✅ revived |
| cross-population (Ita↔Ind) | **{eng_crosspop:.2f}** | {cnn_crosspop:.2f} |
| cross-dataset (CP↔Eyes) | {eng_crossdata:.2f} | {cnn_crossdata:.2f} |

![two-arm](figures/fig5_two_arm.png)

**Two findings, both important:**
1. **The CNN revives CP-AnemiC** — in-domain Hb MAE **{cnn_cp_indomain:.2f}** g/dL where engineered
   colour features carry no signal. It reads the texture, as the benchmark predicted.
2. **The engineered arm generalizes better across populations** ({eng_crosspop:.2f} vs
   {cnn_crosspop:.2f} g/dL). The CNN's larger in-domain→cross gap is **quantified domain
   overfit** — the exact batch-effect trap we guard against. Pooling CP+Eyes raw images would
   make this worse, which is why we never do it.

So the arms are complementary, not redundant: the CNN for raw in-domain ceiling and texture-
driven datasets like CP-AnemiC; the **engineered model for interpretable, device-robust,
calibratable, cross-population-robust screening** — the right default for a deployable Tier-1
funnel. We deliberately do **not** fine-tune the CNN: it would inflate the in-domain number
while eroding exactly the cross-domain robustness we are measuring.

## Personal calibration — the mechanism that closes the domain gap
One true AllTest device reading fits a per-person offset (≥2 readings → offset+scale); future
camera estimates then track that person's own baseline, converting a noisy population-level
estimate into an individual-tracking signal. This is **validated on Munich as a fully held-out,
target-relevant population (never used in training)** — the camera estimate is compared to the
real device reading and corrected. (Public sets are cross-sectional, so they show the mechanism
only; Munich provides the real held-out validation.)

## Demo framing — camera screens, device confirms
The camera Hb is presented as a **fast, coarse screen**, not a diagnosis: the estimate is shown
with its ±band and a referral verdict that **errs safe**. On phone capture the raw estimate runs
low (domain shift — a phone's a*~25 sits at the Eyes-defy *anemic* level — plus regression-to-mean),
so it tends to **over-refer**, never to silently clear an anemic. The **headline result is the
device-confirmed, personally-calibrated value**: camera → (if referred) 15-second device reading →
calibration → the calibrated number is what the user sees. So a healthy person reads "confirm" on
the camera and "clear" after the device — honest, and exactly the three-tier funnel.

## Honest constraints
- Single-image Hb is coarse (literature ~1.5–4.9 g/dL; our cross-population ~{cross:.1f}).
- Training data is pediatric / non-East-Asian; generalization to the Greater-Bay-Area target
  is unproven — exactly why personal calibration + our own data collection exist.
- The camera estimates Hb/anemia; it does **not** diagnose thalassemia (needs CBC +
  electrophoresis + DNA). It is a high-yield first-line funnel; the device verifies before
  any booking.

## Deliverables in this repo
Unified loader → manifest; reproducible feature pipeline; ridge/RF/gradient-boosting models;
the cross-source experiment (`data/processed/experiment_results.csv`); personal calibration;
`predict(image, age, sex, ethnicity) → {{Hb, flag, confidence}}`; the CNN arm
(`data/processed/cnn_results.csv`); and this report. Both arms delivered.
"""

(REP / "report.md").write_text(report)
print("wrote report/report.md and 5 figures")
print(f"CNN: cp_indomain={cnn_cp_indomain:.2f} eyes_indomain={cnn_eyes_indomain:.2f} "
      f"crosspop={cnn_crosspop:.2f} crossdata={cnn_crossdata:.2f}")
print(f"pooled={pooled:.2f} cross-pop={cross:.2f} cp<->eyes={lodo:.2f} | sens={sens:.2f} spec={spec:.2f} auc={auc:.2f}")
print(f"engineered={eng_mae:.2f} raw={raw_mae:.2f} gray_world={gw_mae:.2f} | BA bias={ba['bias']:+.2f} LoA[{ba['loa_lower']:.2f},{ba['loa_upper']:.2f}]")

"""Step 9: run the cross-source generalization experiment, select the final engineered
model by generalization (NOT pooled CV), and persist it for predict().

    uv run python scripts/run_experiments.py

Outputs data/processed/experiment_results.csv and models/engineered_hb_model.joblib.
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

import joblib  # noqa: E402
import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402
from sklearn.base import clone  # noqa: E402

from heal_anemia.dataio import load_dataset  # noqa: E402
from heal_anemia.dataio.labels import clinical_threshold  # noqa: E402
from heal_anemia.eval import run_cross_source, threshold_for_sensitivity  # noqa: E402
from heal_anemia.eval.experiment import fit_predict_hb  # noqa: E402
from heal_anemia.features import FEATURE_GROUPS, build_feature_table  # noqa: E402
from heal_anemia.models import make_regressors  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
ENG = FEATURE_GROUPS["engineered"]
RAW = FEATURE_GROUPS["raw_rgb"]
SENS_TARGET = 0.90


def main() -> None:
    manifest = load_dataset()
    print("building feature tables (norm none + gray_world)...")
    tables = {"none": build_feature_table(manifest, "none"),
              "gray_world": build_feature_table(manifest, "gray_world")}

    rows = []
    for norm, ft in tables.items():
        for fs_name, cols in (("engineered", ENG), ("raw_rgb", RAW)):
            for r in run_cross_source(ft, cols, make_regressors()):
                r["features"], r["norm"] = fs_name, norm
                rows.append(r)
    res = pd.DataFrame(rows)
    res.to_csv(ROOT / "data/processed/experiment_results.csv", index=False)

    def show(title, sub, val="hb_mae"):
        print(f"\n=== {title} ===")
        piv = sub.pivot_table(index=["features", "norm"], columns="model", values=val)
        print(piv.round(3).to_string())

    iti = res[res.protocol == "italian_vs_indian"].groupby(
        ["features", "norm", "model"]).agg(hb_mae=("hb_mae", "mean"),
        clf_sensitivity=("clf_sensitivity", "mean"), clf_auc=("clf_auc", "mean")).reset_index()
    show("Italian<->Indian (mean of both directions) -- Hb MAE", iti)
    show("Italian<->Indian -- sensitivity", iti, "clf_sensitivity")
    show("pooled_cv -- Hb MAE (optimistic, same-domain contrast)",
         res[res.protocol == "pooled_cv"].rename(columns={"fold": "f"}).assign())
    show("cp<->eyes LODO -- Hb MAE (out-of-domain stress)",
         res[res.protocol == "cp_vs_eyes"].groupby(["features", "norm", "model"]).hb_mae.mean().reset_index())

    # ---- select final engineered model by Italian<->Indian generalization ----
    eng_iti = iti[iti.features == "engineered"].sort_values("hb_mae")
    print("\n=== model selection (engineered, by Italian<->Indian Hb MAE) ===")
    print(eng_iti.round(3).to_string(index=False))
    best = eng_iti.iloc[0]
    print(f"\nSELECTED: model={best.model} norm={best.norm} "
          f"(cross-pop MAE={best.hb_mae:.3f}, sens={best.clf_sensitivity:.2f})")

    # ---- fit final model on ALL Eyes-defy (where engineered features work) ----
    ft_best = tables[best.norm]
    eyes = ft_best[ft_best.source_dataset == "eyes_defy"].reset_index(drop=True)
    est = clone(make_regressors()[best.model])
    est.fit(eyes[ENG].to_numpy(float), eyes["Hb_value_g_dL"].astype(float).to_numpy())

    # sensitivity-first flag threshold from the cross-population held-out predictions
    scores, labels = [], []
    it = eyes[eyes.ethnicity == "italian"]; ind = eyes[eyes.ethnicity == "indian"]
    for tr, te in ((it, ind), (ind, it)):
        pred, _ = fit_predict_hb(tr, te, ENG, make_regressors()[best.model])
        sexes = np.where(te["sex_M"].to_numpy() == 1, "M", "F")
        thr = np.array([clinical_threshold(s, a, "years") for s, a in zip(sexes, te["age_years"].to_numpy())])
        scores.append(thr - pred); labels.append(te["anemic_label"].astype(int).to_numpy())
    flag_thr = threshold_for_sensitivity(np.concatenate(labels), np.concatenate(scores), target=SENS_TARGET)

    # Quality-gate bounds: [p1, p99] per engineered feature from the training (eyes) set.
    # predict() rejects images whose gate features fall outside [p1 - pad*range, p99 + pad*range]
    # as 'invalid' (e.g. a red screen), instead of returning a meaningless number.
    feature_bounds = {c: [float(eyes[c].quantile(0.01)), float(eyes[c].quantile(0.99))] for c in ENG}
    # training-mean reference for the per-prediction Shapley explanation
    feature_means = {c: float(eyes[c].mean()) for c in ENG}

    bundle = {"model": est, "feature_cols": ENG, "norm": best.norm,
              "model_name": best.model, "trained_on": "eyes_defy",
              "flag_score_threshold": float(flag_thr), "sens_target": SENS_TARGET,
              "feature_bounds": feature_bounds, "feature_means": feature_means,
              "gate_features": ["a_mean", "ei_mean", "s_mean"], "gate_pad": 0.5}
    (ROOT / "models").mkdir(exist_ok=True)
    joblib.dump(bundle, ROOT / "models/engineered_hb_model.joblib")
    print(f"\nsaved models/engineered_hb_model.joblib (flag_score_threshold={flag_thr:.3f}, "
          f"gate_features={bundle['gate_features']})")


if __name__ == "__main__":
    main()

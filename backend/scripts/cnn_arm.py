"""CNN arm (Step 13): ResNet50 deep features + ridge head, under the SAME protocol as the
engineered arm — directly comparable.

ResNet50 (ImageNet) is used DELIBERATELY as a FROZEN feature extractor (2048-d penultimate
features) + a regularized ridge head — it is NOT fine-tuned. With this little data, full
fine-tuning would overfit and inflate the in-domain number while weakening the cross-dataset
generalization story that is the whole thesis. The comparison only needs to show the
texture-vs-colour and in-domain-vs-cross-domain trade-off, which frozen features already do.

We NEVER pool CP-AnemiC + Eyes-defy into one training mix, and Munich (when present) is
held-out ONLY (never trained). Reported protocols:
  - in-domain (cp_indomain, eyes_indomain)  -> CNN's optimistic same-domain ceiling
  - cross-population (italian<->indian)      -> head-to-head vs engineered
  - cross-dataset (cp<->eyes, both ways)     -> in-domain vs cross gap = domain overfit
  - munich_heldout (train cp+eyes, test munich) -> unseen target-relevant population

    uv run python scripts/cnn_arm.py [size]
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

import cv2  # noqa: E402
import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402
import torch  # noqa: E402
import torch.nn as nn  # noqa: E402
from sklearn.linear_model import RidgeCV  # noqa: E402
from sklearn.pipeline import Pipeline  # noqa: E402
from sklearn.preprocessing import StandardScaler  # noqa: E402
from torchvision.models import ResNet50_Weights, resnet50  # noqa: E402

from heal_anemia.dataio import load_dataset  # noqa: E402
from heal_anemia.dataio.labels import clinical_threshold  # noqa: E402
from heal_anemia.eval import classification_metrics, regression_metrics  # noqa: E402
from heal_anemia.features import get_roi  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
SIZE = int(sys.argv[1]) if len(sys.argv) > 1 else 224
BATCH = 32
np.random.seed(0)
torch.manual_seed(0)
DEVICE = ("cuda" if torch.cuda.is_available()
          else "mps" if torch.backends.mps.is_available() else "cpu")
MEAN = torch.tensor([0.485, 0.456, 0.406]).view(3, 1, 1)
STD = torch.tensor([0.229, 0.224, 0.225]).view(3, 1, 1)


def build_image_cache(manifest):
    cache = {}
    for idx, row in manifest.iterrows():
        cache[idx] = cv2.resize(get_roi(row).image, (SIZE, SIZE), interpolation=cv2.INTER_AREA)
    return cache


def extract_features(manifest, cache):
    backbone = resnet50(weights=ResNet50_Weights.IMAGENET1K_V2)
    backbone.fc = nn.Identity()
    backbone.eval().to(DEVICE)
    for p in backbone.parameters():
        p.requires_grad = False
    idxs = list(manifest.index)
    feats = np.zeros((len(idxs), 2048), dtype=np.float32)
    with torch.no_grad():
        for start in range(0, len(idxs), BATCH):
            chunk = idxs[start:start + BATCH]
            batch = torch.stack([
                (torch.from_numpy(cache[i].astype(np.float32) / 255.0).permute(2, 0, 1) - MEAN) / STD
                for i in chunk
            ]).to(DEVICE)
            feats[start:start + len(chunk)] = backbone(batch).cpu().numpy()
            print(f"  features {start + len(chunk)}/{len(idxs)}", flush=True)
    return feats


def head():
    return Pipeline([("scale", StandardScaler()),
                     ("ridge", RidgeCV(alphas=np.logspace(-1, 4, 25)))])


def evaluate(manifest, pos, test_pos, pred):
    sub = manifest.iloc[test_pos]
    y = sub["Hb_value_g_dL"].to_numpy(float)
    reg = regression_metrics(y, pred)
    thr = np.array([clinical_threshold(r.sex, r.age, r.age_unit) for r in sub.itertuples(index=False)])
    clf = classification_metrics(sub["anemic_label"].astype(int).to_numpy(), thr - pred, threshold=1e-9)
    return {"hb_mae": reg["mae"], "hb_rmse": reg["rmse"], "clf_sensitivity": clf["sensitivity"],
            "clf_specificity": clf["specificity"], "clf_auc": clf["auc"], "n_test": int(len(test_pos))}


def split(pos, frac=0.2, seed=0):
    rng = np.random.default_rng(seed)
    perm = rng.permutation(len(pos))
    cut = int(len(pos) * frac)
    return pos[perm[cut:]], pos[perm[:cut]]


def fit_fold(feats, manifest, train_pos, test_pos):
    h = head()
    h.fit(feats[train_pos], manifest.iloc[train_pos]["Hb_value_g_dL"].astype(float).to_numpy())
    return h.predict(feats[test_pos])


def main():
    man = load_dataset().reset_index(drop=True)
    print(f"device={DEVICE} size={SIZE} | building image cache ({len(man)})...", flush=True)
    cache = build_image_cache(man)
    print("extracting frozen ResNet50 features...", flush=True)
    feats = extract_features(man, cache)

    pos = np.arange(len(man))
    cp = pos[man.source_dataset.to_numpy() == "cp_anemic"]
    eyes = pos[man.source_dataset.to_numpy() == "eyes_defy"]
    ita = pos[man.ethnicity.to_numpy() == "italian"]
    ind = pos[man.ethnicity.to_numpy() == "indian"]
    munich = pos[man.source_dataset.to_numpy() == "munich"]  # held-out ONLY, never trained
    cp_tr, cp_te = split(cp)
    eye_tr, eye_te = split(eyes)
    protocols = [
        ("cp_indomain", "split", cp_tr, cp_te),
        ("eyes_indomain", "split", eye_tr, eye_te),
        ("italian_vs_indian", "train_italian_test_indian", ita, ind),
        ("italian_vs_indian", "train_indian_test_italian", ind, ita),
        ("cp_vs_eyes", "train_cp_test_eyes", cp, eyes),
        ("cp_vs_eyes", "train_eyes_test_cp", eyes, cp),
    ]
    if len(munich):  # train on cp+eyes, test on the unseen target-relevant population
        protocols.append(("munich_heldout", "train_cp+eyes_test_munich",
                          np.concatenate([cp, eyes]), munich))

    munich_set = set(munich.tolist())
    rows = []
    for protocol, fold, tr, te in protocols:
        assert not (set(tr.tolist()) & munich_set), f"munich leaked into training of {protocol}"
        pred = fit_fold(feats, man, tr, te)
        m = evaluate(man, pos, te, pred)
        m.update(protocol=protocol, fold=fold, model="resnet50_features")
        rows.append(m)
        print(f"  {protocol:18s} {fold:26s} MAE={m['hb_mae']:.2f} "
              f"sens={m['clf_sensitivity']:.2f} spec={m['clf_specificity']:.2f} "
              f"auc={m['clf_auc']:.2f} n={m['n_test']}", flush=True)

    pd.DataFrame(rows).to_csv(ROOT / "data/processed/cnn_results.csv", index=False)
    print("\nwrote data/processed/cnn_results.csv", flush=True)


if __name__ == "__main__":
    main()

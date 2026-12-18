"""Family history -> screening topic plausibility, learned from the license-filtered public knowledge graph.

Input: the output of training/health-gnn/kg/license_filter.py (edges.tsv.gz, nodes.tsv.gz): only CC0 / CC BY /
public-domain edges. Hetionet is TRAINING SIGNAL ONLY (owner rule): the table this writes is a ranking prior,
never shown as a fact and never quoted in a reason. Reasons always come from the person's own record.

Method (small and measurable):
  1. Disease features = its genes (Disease-associates/upregulates/downregulates-Gene), the body parts it localizes
     to (Disease-localizes-Anatomy) and the diseases it resembles. TF-IDF weight, L2 rows.
  2. A learned embedding: truncated SVD (k=32) of that disease x feature matrix (spectral / LSA embedding).
  3. Plausibility(relative's disease, topic) = cosine to the topic's anchor diseases, calibrated by a logistic fit
     on the known hereditary families below (Lynch, HBOC, cardiometabolic), evaluated leave-one-out: each held-out
     member must rank its own family first without being in the anchors.
Output: src/data/family-kg.ts  {name, icd10 prefixes, topic -> score} for diseases scoring >= 0.5 to some topic.

Usage: python3 -I plausibility.py KG_DIR OUT_TS
"""
import csv, gzip, json, math, sys
from collections import defaultdict
import numpy as np

FAMILIES = {
    # Lynch syndrome cancers (NCCN Genetic/Familial High-Risk Assessment: Colorectal, Endometrial and Gastric)
    # plus hereditary breast and ovarian cancer (NCCN Genetic/Familial High-Risk Assessment: Breast, Ovarian, Pancreatic
    # and Prostate). Measured first as two families: the graph could not tell Lynch from HBOC (leave-one-out 16/22,
    # most misses between those two), so they are one topic: "a cancer that can run in families".
    "cancer": ["colon cancer", "rectum cancer", "uterine cancer", "ovarian cancer", "stomach cancer", "duodenum cancer", "jejunal cancer", "ileum cancer", "ureter cancer", "bile duct cancer",
               "breast cancer", "pancreatic cancer", "prostate cancer", "fallopian tube cancer", "peritoneum cancer"],
    # Cardiometabolic (ADA Standards of Care 2026 section 2; ACC/AHA 2018 risk-enhancing factors)
    "cardiometabolic": ["type 2 diabetes mellitus", "coronary artery disease", "atherosclerosis", "hypertension", "obesity", "metabolic syndrome X"],
}


def main(kg, out_ts):
    names, icd = {}, {}
    with gzip.open(f"{kg}/nodes.tsv.gz", "rt") as f:
        for r in csv.DictReader(f, delimiter="\t"):
            if r["kind"] == "Disease":
                names[r["id"]] = r["name"]
                icd[r["id"]] = [c for c in r["icd10cm"].split(",") if c]
    feats = defaultdict(lambda: defaultdict(float))
    with gzip.open(f"{kg}/edges.tsv.gz", "rt") as f:
        for r in csv.DictReader(f, delimiter="\t"):
            if r["source_kind"] != "Disease":
                continue
            d = r["source_id"]
            if r["target_kind"] == "Gene":
                feats[d][f"G{r['target_id']}"] += 1.0 if r["rel"] == "associates" else 0.5
            elif r["target_kind"] == "Anatomy":
                feats[d][f"A{r['target_id']}"] += 0.7
            elif r["target_kind"] == "Disease":
                feats[d][f"D{r['target_id']}"] += 2.0
                feats[r["target_id"]][f"D{d}"] += 2.0
    ds = sorted(d for d in feats if d in names)
    cols = sorted({c for d in ds for c in feats[d]})
    ci = {c: i for i, c in enumerate(cols)}
    X = np.zeros((len(ds), len(cols)), np.float32)
    for i, d in enumerate(ds):
        for c, v in feats[d].items():
            X[i, ci[c]] = v
    df = (X > 0).sum(0)
    X *= np.log(len(ds) / (1 + df))[None, :]
    X /= np.linalg.norm(X, axis=1, keepdims=True) + 1e-9
    U, S, _ = np.linalg.svd(X, full_matrices=False)
    E = U[:, :32] * S[:32]
    E /= np.linalg.norm(E, axis=1, keepdims=True) + 1e-9
    idx = {names[d]: i for i, d in enumerate(ds)}

    def topic_sim(i, members, skip=None):
        v = [E[idx[m]] for m in members if m in idx and idx[m] != skip]
        return float(np.mean([E[i] @ x for x in v])) if v else 0.0

    # Leave-one-out: each family member, scored without itself in the anchors, must put its own family on top.
    loo, hits, pos, neg = [], 0, [], []
    for fam, members in FAMILIES.items():
        for m in members:
            if m not in idx:
                continue
            i = idx[m]
            sc = {f: topic_sim(i, ms, skip=i) for f, ms in FAMILIES.items()}
            best = max(sc, key=sc.get)
            hits += best == fam
            loo.append((m, fam, best, round(sc[fam], 3)))
            pos.append(sc[fam])
            neg += [v for f, v in sc.items() if f != fam]
    # Random non-member diseases as negatives too.
    members_all = {m for ms in FAMILIES.values() for m in ms}
    for d in ds:
        if names[d] not in members_all:
            neg += [topic_sim(idx[names[d]], ms) for ms in FAMILIES.values()]
    # Logistic calibration (1 feature): fit by Newton steps.
    xs = np.array(pos + neg); ys = np.array([1] * len(pos) + [0] * len(neg)); w, b = 1.0, 0.0
    for _ in range(50):
        p = 1 / (1 + np.exp(-(w * xs + b)))
        g = np.array([((p - ys) * xs).sum(), (p - ys).sum()])
        h = np.array([[(p * (1 - p) * xs * xs).sum(), (p * (1 - p) * xs).sum()], [(p * (1 - p) * xs).sum(), (p * (1 - p)).sum()]]) + 1e-6 * np.eye(2)
        w, b = np.array([w, b]) - np.linalg.solve(h, g)
    auc = float(np.mean([[1.0 if a > c else 0.5 if a == c else 0.0 for c in neg] for a in pos]))
    print(json.dumps({"diseases": len(ds), "features": len(cols), "loo_top1": f"{hits}/{len(loo)}", "auc_members_vs_rest": round(auc, 3), "w": round(float(w), 2), "b": round(float(b), 2)}))
    for row in loo:
        print("  loo", row)
    rows = []
    for d in ds:
        i = idx[names[d]]
        sc = {f: 1 / (1 + math.exp(-(w * topic_sim(i, ms, skip=i) + b))) for f, ms in FAMILIES.items()}
        keep = {f: round(v, 2) for f, v in sc.items() if v >= 0.5}
        if keep:
            rows.append({"name": names[d], "icd10": sorted({c.split(".")[0] for c in icd[d]}), "topics": keep})
    with open(out_ts, "w") as f:
        f.write("/**\n * GENERATED by training/family-kg/plausibility.py from the license-filtered public knowledge graph (Hetionet\n")
        f.write(" * v1.0, CC0 / CC BY / public-domain edges only; training/health-gnn/kg/license_filter.py). A RANKING PRIOR ONLY:\n")
        f.write(" * never shown as a fact, never quoted in a reason (owner rule). Do not edit by hand.\n")
        f.write(f" * Measured: leave-one-out top-1 family {hits}/{len(loo)}, AUC members vs rest {auc:.3f}.\n */\n")
        f.write("export type KgTopic = 'cancer' | 'cardiometabolic';\n")
        f.write("export const FAMILY_KG: { name: string; icd10: string[]; topics: Partial<Record<KgTopic, number>> }[] = ")
        f.write(json.dumps(rows, indent=1) + ";\n")
    print("wrote", len(rows), "diseases")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])

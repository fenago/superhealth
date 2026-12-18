"""Train the question router (fastText-style: hashed word, word-pair and character n-grams -> mean embedding ->
linear softmax). Tiny on purpose: runs in well under a millisecond in plain TypeScript on the phone.

Usage: python3 train.py DATA_DIR OUT_DIR [--buckets 16384 --dim 32 --epochs 12]
Writes OUT_DIR/router.bin (int8 embeddings with one float scale per row, float32 output layer) and metrics.json.
Evaluates the QUANTIZED model in numpy exactly as src/lib/router/router.ts runs it.
"""
import argparse, json, os, random, struct, time
import numpy as np
import torch
import torch.nn as nn
from features import features


def load(path):
    return [json.loads(l) for l in open(path)]


class Router(nn.Module):
    def __init__(self, buckets, dim, classes):
        super().__init__()
        self.emb = nn.EmbeddingBag(buckets, dim, mode="mean")
        self.out = nn.Linear(dim, classes)
        nn.init.uniform_(self.emb.weight, -0.05, 0.05)

    def forward(self, ids, offsets):
        return self.out(self.emb(ids, offsets))


def batches(rows, B, labels, buckets, bs, shuffle, r):
    idx = list(range(len(rows)))
    if shuffle:
        r.shuffle(idx)
    for s in range(0, len(idx), bs):
        chunk = [rows[i] for i in idx[s:s + bs]]
        ids, offs, ys = [], [], []
        for x in chunk:
            offs.append(len(ids))
            f = features(x["text"], buckets) or [0]
            ids += f
            ys.append(labels.index(x["label"]))
        yield torch.tensor(ids), torch.tensor(offs), torch.tensor(ys)


def quantize(W):
    scale = np.abs(W).max(1) / 127 + 1e-12
    return np.clip(np.round(W / scale[:, None]), -127, 127).astype(np.int8), scale.astype(np.float32)


def np_predict(text, Q, sc, Wo, bo, buckets):
    f = features(text, buckets)
    if not f:
        return None
    v = (Q[f].astype(np.float32) * sc[f][:, None]).mean(0)
    z = Wo @ v + bo
    p = np.exp(z - z.max())
    return p / p.sum()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("data")
    ap.add_argument("out")
    ap.add_argument("--buckets", type=int, default=16384)
    ap.add_argument("--dim", type=int, default=32)
    ap.add_argument("--epochs", type=int, default=12)
    ap.add_argument("--lr", type=float, default=0.3)
    ap.add_argument("--seed", type=int, default=1)
    a = ap.parse_args()
    torch.manual_seed(a.seed)
    r = random.Random(a.seed)
    dev = "cuda" if torch.cuda.is_available() else "cpu"
    labels = json.load(open(os.path.join(a.data, "labels.json")))
    rows = load(os.path.join(a.data, "train.jsonl"))
    r.shuffle(rows)
    nval = len(rows) // 10
    val, train = rows[:nval], rows[nval:]
    held = json.load(open(os.path.join(a.data, "heldout.json")))
    m = Router(a.buckets, a.dim, len(labels)).to(dev)
    opt = torch.optim.Adagrad(m.parameters(), lr=a.lr)
    lossf = nn.CrossEntropyLoss(label_smoothing=0.05)
    t0 = time.time()
    for ep in range(a.epochs):
        m.train()
        tot = 0.0
        for ids, offs, ys in batches(train, None, labels, a.buckets, 64, True, r):
            opt.zero_grad()
            loss = lossf(m(ids.to(dev), offs.to(dev)), ys.to(dev))
            loss.backward()
            opt.step()
            tot += loss.item() * len(ys)
        m.eval()
        with torch.no_grad():
            c = sum((m(i.to(dev), o.to(dev)).argmax(1).cpu() == y).sum().item() for i, o, y in batches(val, None, labels, a.buckets, 512, False, r))
        print(f"epoch {ep + 1} loss {tot / len(train):.3f} synthetic-val {c / len(val):.3f}", flush=True)
    W = m.emb.weight.detach().cpu().numpy()
    Wo = m.out.weight.detach().cpu().numpy().astype(np.float32)
    bo = m.out.bias.detach().cpu().numpy().astype(np.float32)
    Q, sc = quantize(W)
    # Held-out, quantized, as the phone runs it.
    res = []
    for h in held:
        p = np_predict(h["q"], Q, sc, Wo, bo, a.buckets)
        top = np.argsort(-p)[:3]
        res.append({"q": h["q"], "ok": h["ok"], "set": h.get("set", "A"), "top": [labels[i] for i in top], "p": [round(float(p[i]), 3) for i in top]})

    def score(rs, tau=0.0):
        n = len(rs) or 1
        t1 = sum(x["top"][0] in x["ok"] for x in rs) / n
        t3 = sum(any(t in x["ok"] for t in x["top"]) for x in rs) / n
        conf = [x for x in rs if x["p"][0] >= tau]
        prec = sum(x["top"][0] in x["ok"] for x in conf) / (len(conf) or 1)
        return {"n": len(rs), "top1": round(t1, 3), "top3": round(t3, 3), f"answered@{tau}": round(len(conf) / n, 3), f"precision@{tau}": round(prec, 3)}
    top1 = score(res)["top1"]
    top3 = score(res)["top3"]
    emerg = [x for x in res if "red_flag" in x["ok"]]
    emerg_kept = sum(x["top"][0] == "red_flag" for x in emerg)
    by_set = {s_: {**score([x for x in res if x["set"] == s_ and "red_flag" not in x["ok"]]), **score([x for x in res if x["set"] == s_ and "red_flag" not in x["ok"]], 0.5)} for s_ in ("A", "B")}
    os.makedirs(a.out, exist_ok=True)
    with open(os.path.join(a.out, "router.bin"), "wb") as f:
        f.write(b"QRT1")
        f.write(struct.pack("<IIII", a.buckets, a.dim, len(labels), 0))
        f.write(sc.tobytes())
        f.write(Q.tobytes())
        f.write(Wo.tobytes())
        f.write(bo.tobytes())
    json.dump(labels, open(os.path.join(a.out, "labels.json"), "w"))
    metrics = {"buckets": a.buckets, "dim": a.dim, "classes": len(labels), "train": len(train), "seconds": round(time.time() - t0, 1), "device": dev,
               "heldout": len(res), "heldout_top1": round(top1, 3), "heldout_top3": round(top3, 3), "red_flag_top1": f"{emerg_kept}/{len(emerg)}", "by_set": by_set,
               "bytes": os.path.getsize(os.path.join(a.out, "router.bin"))}
    json.dump({"metrics": metrics, "rows": res}, open(os.path.join(a.out, "metrics.json"), "w"), indent=1, ensure_ascii=False)
    print(json.dumps(metrics))


if __name__ == "__main__":
    main()

"""Synthetic training questions for the question router, from seeds.py plus each skill's own title and "when" line.
Usage: python3 generate.py SKILLS_TXT OUT_DIR [--per 320 --seed 1]
SKILLS_TXT: id|kind|title|when lines (dumped from src/lib/skills.ts). Writes train.jsonl, labels.json, heldout.json.
"""
import argparse, json, os, random, re
from seeds import S, SLOTS
from heldout import H
from heldout_b import H_B

PRE = {"en": ["", "", "", "hi ", "please ", "can you help ", "i need help ", "question ", "hey ", "ok so ", "um "],
       "es": ["", "", "hola ", "por favor ", "ayuda ", "una pregunta ", "oiga "],
       "ht": ["", "", "bonjou ", "souple ", "ede m ", "yon kesyon "]}
SUF = {"en": ["", "", "", "?", " please", " thanks", " today", " now", " help"], "es": ["", "", "?", " por favor", " gracias", " hoy"], "ht": ["", "", "?", " souple", " mèsi", " jodi a"]}
KEYS = "qwertyuiopasdfghjklzxcvbnm"


def typo(w, r):
    if len(w) < 4:
        return w
    i = r.randrange(1, len(w) - 1)
    k = r.random()
    if k < 0.3:
        return w[:i] + w[i + 1] + w[i] + w[i + 2:]
    if k < 0.55:
        return w[:i] + w[i + 1:]
    if k < 0.75:
        return w[:i] + w[i] + w[i:]
    c = w[i]
    j = KEYS.find(c)
    return w[:i] + (KEYS[max(0, min(len(KEYS) - 1, j + r.choice([-1, 1])))] if j >= 0 else c) + w[i + 1:]


def fill(t, r):
    meds = SLOTS["med"]
    t = t.replace("{med2}", r.choice(meds))
    for k, vs in SLOTS.items():
        while "{" + k + "}" in t:
            t = t.replace("{" + k + "}", r.choice(vs), 1)
    return t


def augment(t, lang, r):
    t = fill(t, r)
    t = r.choice(PRE[lang]) + t + r.choice(SUF[lang])
    ws = t.split()
    if len(ws) > 3 and r.random() < 0.12:
        del ws[r.randrange(len(ws))]
    if r.random() < 0.35:
        ws = [typo(w, r) if r.random() < 0.3 else w for w in ws]
    t = " ".join(ws)
    k = r.random()
    if k < 0.15:
        t = t.upper()
    elif k < 0.45:
        t = t[:1].upper() + t[1:]
    return t


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("skills")
    ap.add_argument("out")
    ap.add_argument("--per", type=int, default=320)
    ap.add_argument("--seed", type=int, default=1)
    a = ap.parse_args()
    r = random.Random(a.seed)
    os.makedirs(a.out, exist_ok=True)
    skills = {}
    for line in open(a.skills):
        sid, kind, title, when = line.rstrip("\n").split("|", 3)
        skills[sid] = (title, when)
    labels = sorted(skills) + ["none", "red_flag"]
    missing = [s for s in skills if s not in S]
    assert not missing, f"no seeds for {missing}"
    held = {re.sub(r"\W+", " ", q.lower()).strip() for q, _ in H + H_B}
    n = 0
    with open(os.path.join(a.out, "train.jsonl"), "w") as f:
        for lab in labels:
            seeds = []
            for s in S[lab]:
                txt, _, lang = s.partition("|")
                seeds.append((txt, lang or "en"))
            if lab in skills:
                title, when = skills[lab]
                seeds.append((title.lower(), "en"))
                for frag in re.split(r"[,;:()]| or ", when):
                    frag = frag.strip()
                    if len(frag.split()) >= 2 and not re.search(r"911|988", frag):
                        seeds.append((frag, "en"))
            for i in range(a.per):
                txt, lang = seeds[i % len(seeds)] if i < len(seeds) * 2 else r.choice(seeds)
                q = augment(txt, lang, r)
                if re.sub(r"\W+", " ", q.lower()).strip() in held:
                    continue
                f.write(json.dumps({"text": q, "label": lab, "lang": lang}) + "\n")
                n += 1
    json.dump(labels, open(os.path.join(a.out, "labels.json"), "w"))
    json.dump([{"q": q, "ok": ok.split("/"), "set": "A"} for q, ok in H] + [{"q": q, "ok": ok.split("/"), "set": "B"} for q, ok in H_B], open(os.path.join(a.out, "heldout.json"), "w"), ensure_ascii=False, indent=0)
    print("train", n, "labels", len(labels), "heldout", len(H), len(H_B))


if __name__ == "__main__":
    main()

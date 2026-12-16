"""Pack OCR boxes + truth into the bench fixture scripts/lab-photo-testset/cases.json.gz.
Usage: python3 pack.py OUT_DIR FIXTURE [--every N]
OUT_DIR holds photos/photos.jsonl, pages.jsonl, pdf/, ocr.jsonl (from ocr.swift). Boxes rounded to 4 places.
Truth fields are as printed on the synthetic page (name, value, unit, range, flag, alt names)."""
import argparse, collections, gzip, json, os

ap = argparse.ArgumentParser()
ap.add_argument("out")
ap.add_argument("fixture")
ap.add_argument("--every", type=int, default=1)
a = ap.parse_args()
photos = {}
for l in open(os.path.join(a.out, "photos/photos.jsonl")):
    r = json.loads(l)
    photos[r["image"].split("out/", 1)[-1]] = r
pages = collections.defaultdict(list)
for l in open(os.path.join(a.out, "pages.jsonl")):
    r = json.loads(l)
    pages[r["report"]].append(r)
cases = []
for i, l in enumerate(open(os.path.join(a.out, "ocr.jsonl"))):
    o = json.loads(l)
    path = o["path"].split("out/", 1)[-1]
    boxes = [[[b["text"], round(b["x"], 4), round(b["y"], 4), round(b["w"], 4), round(b["h"], 4)] for b in p] for p in o["pages"]]
    keep = lambda rows: [{k: r[k] for k in ("name", "value", "unit", "range", "flag", "alt")} for r in rows]
    if path.endswith(".pdf"):
        rep = os.path.basename(path)[:-4]
        ps = sorted(pages[rep], key=lambda r: r["page"])
        truth = [r for p in ps for r in keep(p["rows"])]
        cases.append({"id": rep + ".pdf", "layout": ps[0]["layout"], "level": "pdf", "collected": ps[0]["collected"], "boxes": boxes, "rows": truth})
    else:
        if i % a.every:
            continue
        p = photos[path]
        cases.append({"id": os.path.basename(path), "layout": p["layout"], "level": p["level"], "collected": p["collected"], "boxes": boxes, "rows": keep(p["rows"])})
with gzip.open(a.fixture, "wt") as f:
    json.dump({"note": "SYNTHETIC lab report photos and PDFs (training/lab-reports). Made-up people, look-alike layouts, no real logos. Boxes from Apple Vision (ocr.swift = LabOcrModule's settings).", "cases": cases}, f, separators=(",", ":"))
print(len(cases), os.path.getsize(a.fixture))

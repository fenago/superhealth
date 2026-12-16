"""Make a clean page look like a phone photo of paper: perspective, rotation, crumple, shadow, low light,
blur, noise, JPEG. Levels: scan (flat, slight noise), mild, moderate, hard.

Usage: python3 camera.py pages.jsonl outdir [--levels scan,mild,moderate,hard] [--workers 8]
Writes outdir/<level>/<page>.jpg and outdir/photos.jsonl (page manifest + level + params).
"""
import argparse, json, os, random
from multiprocessing import Pool
import cv2
import numpy as np

LEVELS = {
    # persp: corner jitter (share of size); rot: degrees; crumple: px; shadow: max darkening; light: gain range;
    # blur: max sigma; motion: max px; noise: sd; jpeg: quality range; out: output width range
    "scan": dict(persp=0.0, rot=0.6, crumple=0, shadow=0.0, light=(0.95, 1.0), blur=0.4, motion=0, noise=2, jpeg=(85, 95), out=(1700, 1700)),
    "mild": dict(persp=0.03, rot=3, crumple=4, shadow=0.25, light=(0.8, 1.0), blur=0.8, motion=3, noise=4, jpeg=(75, 92), out=(1800, 2600)),
    "moderate": dict(persp=0.06, rot=6, crumple=9, shadow=0.45, light=(0.6, 0.9), blur=1.3, motion=6, noise=7, jpeg=(60, 85), out=(1500, 2200)),
    "hard": dict(persp=0.10, rot=10, crumple=12, shadow=0.6, light=(0.4, 0.75), blur=1.9, motion=10, noise=11, jpeg=(45, 75), out=(1200, 1800)),
}


def crumple(img, r, amp):
    if amp <= 0:
        return img, None
    h, w = img.shape[:2]
    gx = cv2.resize(np.float32(np.random.default_rng(r.randint(0, 1 << 30)).normal(0, 1, (6, 5))), (w, h), interpolation=cv2.INTER_CUBIC)
    gy = cv2.resize(np.float32(np.random.default_rng(r.randint(0, 1 << 30)).normal(0, 1, (6, 5))), (w, h), interpolation=cv2.INTER_CUBIC)
    mx, my = np.meshgrid(np.arange(w, dtype=np.float32), np.arange(h, dtype=np.float32))
    out = cv2.remap(img, mx + gx * amp, my + gy * amp, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
    # Creases catch light differently: shade by the slope of the displacement, plus a fold line or two.
    shade = 1 + 0.04 * (cv2.Sobel(gx, cv2.CV_32F, 1, 0, ksize=5) / 40 + cv2.Sobel(gy, cv2.CV_32F, 0, 1, ksize=5) / 40) * amp
    for _ in range(r.randint(0, 2)):
        x0 = r.randint(0, w)
        cv2.line(shade, (x0, 0), (x0 + r.randint(-w // 4, w // 4), h), 0.9, r.randint(2, 6))
    return np.clip(out * shade[..., None], 0, 255).astype(np.uint8), None


def photo(img, r, p):
    h, w = img.shape[:2]
    img, _ = crumple(img, r, p["crumple"])
    # Put the page on a darker table, then a perspective warp + small rotation.
    pad = int(0.08 * w) if p["persp"] > 0 else 0
    bg = np.full((h + 2 * pad, w + 2 * pad, 3), [r.randint(60, 140)] * 3, np.uint8)
    bg = np.clip(bg + np.random.default_rng(r.randint(0, 1 << 30)).normal(0, 6, bg.shape), 0, 255).astype(np.uint8)
    bg[pad:pad + h, pad:pad + w] = img
    H, W = bg.shape[:2]
    j = p["persp"]
    src = np.float32([[pad, pad], [pad + w, pad], [pad + w, pad + h], [pad, pad + h]])
    dst = src + np.float32([[r.uniform(-j, j) * w, r.uniform(-j, j) * h] for _ in range(4)])
    M = cv2.getPerspectiveTransform(src, dst)
    R = cv2.getRotationMatrix2D((W / 2, H / 2), r.uniform(-p["rot"], p["rot"]), 1.0)
    M = np.vstack([R, [0, 0, 1]]) @ M
    out = cv2.warpPerspective(bg, M, (W, H), borderMode=cv2.BORDER_REPLICATE)
    out = out.astype(np.float32)
    # Shadow: a soft polygon (a hand or the phone) darkening part of the page.
    if p["shadow"] > 0 and r.random() < 0.8:
        mask = np.zeros((H, W), np.float32)
        pts = np.int32([[r.randint(0, W), r.randint(0, H)] for _ in range(r.randint(3, 5))])
        cv2.fillPoly(mask, [cv2.convexHull(pts)], 1.0)
        mask = cv2.GaussianBlur(mask, (0, 0), W / 25)
        out *= (1 - r.uniform(0.3, 1) * p["shadow"] * mask)[..., None]
    # Low light: gain, a light falloff from one side, a warm or cool cast.
    gain = r.uniform(*p["light"])
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    cx, cy = r.uniform(0, W), r.uniform(0, H)
    fall = 1 - 0.35 * (1 - gain) * np.sqrt(((xx - cx) / W) ** 2 + ((yy - cy) / H) ** 2)
    cast = np.float32([r.uniform(0.9, 1.05), 1.0, r.uniform(0.92, 1.1)])
    out = out * gain * fall[..., None] * cast
    # Blur: defocus and hand motion.
    s = r.uniform(0, p["blur"])
    if s > 0.2:
        out = cv2.GaussianBlur(out, (0, 0), s)
    m = r.randint(0, p["motion"]) if p["motion"] else 0
    if m >= 2:
        k = np.zeros((m, m), np.float32)
        ang = r.uniform(0, np.pi)
        c = (m - 1) / 2
        cv2.line(k, (int(c - c * np.cos(ang)), int(c - c * np.sin(ang))), (int(c + c * np.cos(ang)), int(c + c * np.sin(ang))), 1, 1)
        out = cv2.filter2D(out, -1, k / max(k.sum(), 1))
    # Sensor noise grows in the dark.
    out += np.random.default_rng(r.randint(0, 1 << 30)).normal(0, p["noise"] / max(gain, 0.4), out.shape)
    out = np.clip(out, 0, 255).astype(np.uint8)
    ow = r.randint(*p["out"])
    out = cv2.resize(out, (ow, int(H * ow / W)), interpolation=cv2.INTER_AREA)
    return out


def job(args):
    rec, level, outdir = args
    r = random.Random(f"{rec['clean']}|{level}")
    img = cv2.imread(rec["clean"])
    out = photo(img, r, LEVELS[level])
    path = os.path.join(outdir, level, os.path.basename(rec["clean"]).replace(".png", ".jpg"))
    cv2.imwrite(path, out, [cv2.IMWRITE_JPEG_QUALITY, r.randint(*LEVELS[level]["jpeg"])])
    return {**rec, "level": level, "image": path}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("pages")
    ap.add_argument("outdir")
    ap.add_argument("--levels", default="scan,mild,moderate,hard")
    ap.add_argument("--workers", type=int, default=8)
    a = ap.parse_args()
    levels = a.levels.split(",")
    for l in levels:
        os.makedirs(os.path.join(a.outdir, l), exist_ok=True)
    recs = [json.loads(l) for l in open(a.pages)]
    # Each page gets one level (round robin by report), so the set covers every level without 4x the OCR.
    jobs = []
    for i, rec in enumerate(recs):
        lv = levels[hash(rec["report"]) % len(levels)]
        jobs.append((rec, lv, a.outdir))
    with Pool(a.workers) as pool, open(os.path.join(a.outdir, "photos.jsonl"), "w") as f:
        for out in pool.imap(job, jobs, chunksize=4):
            f.write(json.dumps(out) + "\n")


if __name__ == "__main__":
    main()

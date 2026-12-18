"""Draw synthetic lab reports as clean page images (PNG) and as PDFs, in three layout look-alikes:
'quest' (a Quest-format table: Test Name | In Range | Out Of Range | Reference Range | Lab), 'seller'
(the same Quest-format report as a direct-to-consumer seller such as Jason Health delivers it), and
'labcorp' (Test | Current Result and Flag | Previous Result and Date | Units | Reference Interval).

Look-alikes of public SAMPLE reports only: no logos, no trademarks, no real lab or company names, made-up
people, and "SYNTHETIC - NOT A REAL PERSON" printed at the top and bottom of every page.

Usage: python3 render.py reports.jsonl outdir [--limit N] [--pdf-every K]
"""
import argparse, json, os, random
from PIL import Image, ImageDraw, ImageFont

W, H = 1700, 2200  # US letter at 200 dpi
HELV = "/System/Library/Fonts/Helvetica.ttc"
BANNER = "SYNTHETIC - NOT A REAL PERSON"
_fonts = {}


def font(size, bold=False):
    k = (size, bold)
    if k not in _fonts:
        _fonts[k] = ImageFont.truetype(HELV, size, index=1 if bold else 0)
    return _fonts[k]


class Page:
    def __init__(self):
        self.im = Image.new("RGB", (W, H), "white")
        self.d = ImageDraw.Draw(self.im)

    def t(self, x, y, s, size=26, bold=False, fill=(20, 20, 20)):
        self.d.text((int(x * W), int(y)), s, font=font(size, bold), fill=fill)

    def line(self, y, x0=0.05, x1=0.95, w=2, fill=(60, 60, 60)):
        self.d.line([(int(x0 * W), int(y)), (int(x1 * W), int(y))], fill=fill, width=w)

    def banner(self, y):
        self.d.rectangle([int(0.05 * W), y - 6, int(0.95 * W), y + 40], outline=(170, 0, 0), width=3)
        self.t(0.30, y, BANNER, 32, True, (170, 0, 0))


def mmdd(s, r, plus):
    m, d, y = s.split("/")
    dd = min(28, int(d) + plus)
    return f"{m}/{dd:02d}/{y}"


def quest_pages(rep, r, seller):
    q_head = []
    reported = mmdd(rep["collected"], r, r.choice([1, 2]))
    pid = f"ZZ{r.randint(1000000, 9999999)}"
    spec = f"TQ{r.randint(100000, 999999)}X"
    rows = rep["rows"]
    per = r.choice([14, 18, 22, 28])
    chunks = [rows[i:i + per] for i in range(0, len(rows), per)]
    pages = []
    for n, chunk in enumerate(chunks):
        p = Page()
        p.banner(40)
        y = 110
        if seller and n == 0:
            p.t(0.05, y, "SAMPLE DIRECT LAB SELLER - Your Lab Results", 34, True, (30, 60, 120)); y += 56
        p.t(0.05, y, "Report Status: Final", 26, True); y += 44
        p.t(0.05, y, rep["patient"], 34, True); y += 56
        p.t(0.05, y, "Patient Information", 24, True); p.t(0.38, y, "Specimen Information", 24, True); p.t(0.70, y, "Client Information", 24, True); y += 38
        left = [f"DOB: {rep['dob']}   AGE: {rep['age']}", f"Gender: {rep['sex']}", "Fasting: Y", f"Patient ID: {pid}"]
        mid = [f"Specimen: {spec}", f"Requisition: {r.randint(1000000, 9999999)}", f"Lab Ref #: {spec}", f"Collected: {rep['collected']} / 07:{r.randint(10,59)} EDT", f"Received: {rep['collected']} / 20:{r.randint(10,59)} EDT", f"Reported: {reported} / 06:{r.randint(10,59)} EDT"]
        right = [f"Client #: {r.randint(10000000, 99999999)}", "SAMPLE DIRECT LAB SELLER" if seller else "SAMPLE FAMILY CLINIC", "PO BOX 0000", "NOWHERE, ZZ 00000"]
        for i in range(max(len(left), len(mid), len(right))):
            if i < len(left): p.t(0.05, y, left[i], 23)
            if i < len(mid): p.t(0.38, y, mid[i], 23)
            if i < len(right): p.t(0.70, y, right[i], 23)
            y += 32
        y += 24
        p.line(y); y += 10
        for x, s in [(0.05, "Test Name"), (0.46, "In Range"), (0.58, "Out Of Range"), (0.71, "Reference Range"), (0.90, "Lab")]:
            p.t(x, y, s, 24, True)
        y += 38
        p.line(y, w=1); y += 16
        panel = None
        from catalog import PANELS_Q
        for row in chunk:
            if row["panel"] != panel:
                panel = row["panel"]
                if PANELS_Q.get(panel):
                    p.t(0.05, y, PANELS_Q[panel], 25, True); y += 40
            p.t(0.08, y, row["name"], 24)
            val = row["value"] + (f" {row['printedFlag']}" if row["printedFlag"] else "")
            p.t(0.58 if row["printedFlag"] else 0.46, y, val, 24, bool(row["printedFlag"]))
            p.t(0.71, y, (row["range"] + (" " + row["unit"] if row["unit"] else "")).strip(), 24)
            p.t(0.90, y, "EZ", 24)
            y += 40
            if r.random() < 0.06:
                p.t(0.10, y, "This test was performed using a method that is not FDA cleared.", 20, False, (80, 80, 80)); y += 34
        y = H - 240
        p.line(y, w=1); y += 12
        p.t(0.05, y, "PERFORMING SITE:", 21, True); y += 30
        p.t(0.05, y, "EZ SAMPLE REFERENCE LABORATORY, 100 MADE UP ROAD, NOWHERE, ZZ 00000-0000 Laboratory Director: A SAMPLE, MD", 19); y += 40
        p.t(0.05, y, f"PAGE {n + 1} OF {len(chunks)}", 22, True)
        p.banner(H - 70)
        pages.append((p.im, chunk))
    return pages


def labcorp_pages(rep, r):
    from catalog import PANELS_L
    rows = rep["rows"]
    per = r.choice([10, 14, 18, 24])
    chunks = [rows[i:i + per] for i in range(0, len(rows), per)]
    reported = mmdd(rep["collected"], r, 1)
    panels = []
    for row in rows:
        nm = PANELS_L.get(row["panel"]) or "Other Tests"
        if nm not in panels: panels.append(nm)
    pages = []
    for n, chunk in enumerate(chunks):
        p = Page()
        p.banner(40)
        y = 110
        p.t(0.05, y, rep["patient"], 30, True); p.t(0.40, y, f"DOB: {rep['dob']}", 26); p.t(0.75, y, "Patient Report", 30, True); y += 48
        p.t(0.05, y, f"Patient ID: {r.randint(100000000, 999999999)}   Age: {rep['age']}   Account Number: {r.randint(10000000, 99999999)}", 23); y += 34
        p.t(0.05, y, f"Specimen ID: {r.randint(100,999)}-{r.randint(100,999)}-{r.randint(1000,9999)}-0   Sex: {'Female' if rep['sex']=='F' else 'Male'}   Ordering Physician: A EXAMPLE", 23); y += 34
        p.t(0.05, y, f"Date Collected: {rep['collected']}   Date Received: {rep['collected']}   Date Reported: {reported}   Fasting: Yes", 23); y += 44
        if n == 0:
            p.t(0.05, y, "Ordered Items: " + "; ".join(panels), 23); y += 44
        panel = None
        for row in chunk:
            pn = PANELS_L.get(row["panel"]) or "Other Tests"
            if pn != panel:
                panel = pn
                y += 8
                p.t(0.05, y, pn, 26, True); y += 40
                p.line(y, w=1); y += 8
                for x, s in [(0.05, "Test"), (0.30, "Current Result and Flag"), (0.52, "Previous Result and Date"), (0.73, "Units"), (0.84, "Reference Interval")]:
                    p.t(x, y, s, 21, True)
                y += 32
                p.line(y, w=1); y += 12
            nm = row["name"]
            p.t(0.06, y, nm, 24)
            wpx = p.d.textlength(nm, font=font(24))
            p.d.text((int(0.06 * W + wpx + 6), y - 6), "01", font=font(15), fill=(20, 20, 20))
            val = row["value"] + (f" {row['printedFlag']}" if row["printedFlag"] else "")
            p.t(0.30, y, val, 24, bool(row["printedFlag"]))
            if rep["withPrevious"] and row["value"][:1].isdigit():
                try:
                    pv = float(row["value"]) * r.uniform(0.85, 1.15)
                    dec = len(row["value"].split(".")[1]) if "." in row["value"] else 0
                    p.t(0.52, y, f"{pv:.{dec}f}   {rep['collected'][:6]}{int(rep['collected'][-4:]) - 1}", 22)
                except ValueError:
                    pass
            p.t(0.73, y, row["unit"], 22)
            p.t(0.84, y, row["range"], 22)
            y += 40
        y = H - 250
        p.t(0.05, y, "Performing Labs", 21, True); y += 30
        p.t(0.05, y, "01: ZZ - Sample Clinical Laboratory, 1 Made Up Road, Nowhere, ZZ 00000-0000 Dir: A Sample, MD", 19); y += 36
        p.line(y, w=1); y += 10
        p.t(0.05, y, f"Date Issued and Reported: {reported} 1530 ET   Final Report   Page {n + 1} of {len(chunks)}", 21); y += 30
        p.t(0.05, y, "This document contains private and confidential health information.", 18, False, (90, 90, 90))
        p.banner(H - 70)
        pages.append((p.im, chunk))
    return pages


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("reports")
    ap.add_argument("outdir")
    ap.add_argument("--limit", type=int, default=10**9)
    ap.add_argument("--pdf-every", type=int, default=10)
    a = ap.parse_args()
    os.makedirs(os.path.join(a.outdir, "clean"), exist_ok=True)
    os.makedirs(os.path.join(a.outdir, "pdf"), exist_ok=True)
    man = open(os.path.join(a.outdir, "pages.jsonl"), "w")
    for i, line in enumerate(open(a.reports)):
        if i >= a.limit:
            break
        rep = json.loads(line)
        r = random.Random(hash(rep["id"]) & 0xFFFFFFFF)
        pages = labcorp_pages(rep, r) if rep["layout"] == "labcorp" else quest_pages(rep, r, rep["layout"] == "seller")
        ims = []
        for k, (im, chunk) in enumerate(pages):
            path = os.path.join(a.outdir, "clean", f"{rep['id']}-p{k + 1}.png")
            im.save(path)
            ims.append(im)
            man.write(json.dumps({"report": rep["id"], "layout": rep["layout"], "page": k + 1, "pages": len(pages), "clean": path, "collected": rep["collectedISO"], "rows": [{kk: row[kk] for kk in ("name", "value", "unit", "range", "flag", "alt", "code")} for row in chunk]}) + "\n")
        if i % a.pdf_every == 0:
            ims[0].save(os.path.join(a.outdir, "pdf", f"{rep['id']}.pdf"), save_all=True, append_images=ims[1:], resolution=200)
    man.close()


if __name__ == "__main__":
    main()

"""Synthea lab results -> synthetic lab REPORTS (truth JSON), one per blood draw.

Input: a laboratory-only slice of Synthea's observations.csv (synthetic people; no real person).
Output: reports.jsonl, each line {id, layout, patient, dob, sex, collected, reported, rows:[...]} where each
row is what a careful person would copy off the paper: name, value, unit, range, flag, exactly as printed.

Names are made up here (not Synthea's), and every page says SYNTHETIC - NOT A REAL PERSON.
Usage: python3 make_reports.py lab_obs.csv out/reports.jsonl --n 900 --seed 7
"""
import argparse, csv, json, random
from collections import defaultdict
from catalog import T, SKIP, PANEL_OF, ua_word, UA_NORMAL

FIRST = "ROSA MARIA ANA LUIS JOSE CARLOS NADIA OMAR GRACE HENRY IRIS JUNE KARL LENA MILO NORA OTTO PAULA QUINN RUTH SAUL TESSA UMA VERA WADE YARA ZANE ALMA BRUNO CLEO DARIO EDNA FELIX GIA HUGO INES JONAH KIRA LEO MAEVE NICO OLGA PIA REMY SOFIA THEO".split()
LAST = "TEST SAMPLE EXAMPLE DEMO MOCKLEY FAKERSON PLACEHOLD SPECIMEN TRIALWOOD DUMMYFIELD NOTREAL MADEUPSKI FICTIONE INVENTO PRETENDA SYNTHWELL".split()


def fmt(v, dec):
    return f"{v:.{dec}f}"


def rng_text(layout, lo, hi, dec):
    f = lambda x: fmt(x, dec)
    if layout == "labcorp":
        if lo is not None and hi is not None:
            return f"{f(lo)}-{f(hi)}"
        if lo is not None:
            return f">{fmt(lo - (1 if dec == 0 else 10 ** -dec), dec)}"
        if hi is not None:
            return f"0-{fmt(hi - (1 if dec == 0 else 10 ** -dec), dec)}"
        return ""
    if lo is not None and hi is not None:
        return f"{f(lo)}-{f(hi)}"
    if lo is not None:
        return f"> OR = {f(lo)}"
    if hi is not None:
        return f"<{f(hi)}"
    return ""


def row_for(layout, code, raw):
    qn, ln, qu, lu, lo, hi, dec, kind = T[code]
    name = ln if layout == "labcorp" else qn
    unit = lu if layout == "labcorp" else qu
    if kind == "ua":
        w = ua_word(code, raw)
        normal = UA_NORMAL.get(code, "NEGATIVE")
        flag = "" if w == normal else ("A" if layout != "labcorp" else "Abnormal")
        value = w.title() if layout == "labcorp" else w
        rng = normal.title() if layout == "labcorp" else normal
        return {"code": code, "name": name, "value": value, "unit": "", "range": rng, "flag": "A" if flag else "", "printedFlag": flag, "panel": PANEL_OF.get(code, "other"), "alt": [qn, ln]}
    try:
        v = float(raw)
    except ValueError:
        return None
    ref = hi if hi is not None else (lo if lo is not None else 1)
    if v <= 0 and code not in ("33914-3",) or v > 6 * max(ref, 1):
        return None
    v = round(v, dec)
    flag = "H" if hi is not None and v > hi else ("L" if lo is not None and v < lo else "")
    printed = {"H": "High", "L": "Low"}.get(flag, "") if layout == "labcorp" else flag
    return {"code": code, "name": name, "value": fmt(v, dec), "unit": unit, "range": rng_text(layout, lo, hi, dec), "flag": flag, "printedFlag": printed, "panel": PANEL_OF.get(code, "other"), "alt": [qn, ln]}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("src")
    ap.add_argument("out")
    ap.add_argument("--n", type=int, default=900)
    ap.add_argument("--seed", type=int, default=7)
    a = ap.parse_args()
    r = random.Random(a.seed)
    draws = defaultdict(list)
    with open(a.src) as f:
        for row in csv.reader(f):
            if len(row) < 9 or row[3] != "laboratory":
                continue
            code = row[4]
            if code in SKIP or code not in T:
                continue
            draws[(row[1], row[0])].append((code, row[6]))
    keys = [k for k, v in draws.items() if 4 <= len({c for c, _ in v}) <= 40]
    r.shuffle(keys)
    layouts = ["quest", "labcorp", "seller"]
    n = 0
    with open(a.out, "w") as out:
        for k in keys:
            if n >= a.n:
                break
            layout = layouts[n % 3]
            lay = "quest" if layout == "seller" else layout
            seen, rows = set(), []
            for code, raw in draws[k]:
                if code in seen:
                    continue
                rr = row_for(lay, code, raw)
                if rr:
                    seen.add(code)
                    rows.append(rr)
            # One printed name per page section: drop twins that print the same name in the same panel.
            uniq, names = [], set()
            for rr in sorted(rows, key=lambda x: ["chem", "cbc", "lipid", "other", "ua"].index(x["panel"])):
                key = (rr["panel"], rr["name"].lower())
                if key in names:
                    continue
                names.add(key)
                uniq.append(rr)
            if len(uniq) < 4:
                continue
            uniq = uniq[:28]
            y, m, d = k[1][:10].split("-")
            y = str(r.choice([2024, 2025, 2026]))
            age = r.randint(19, 88)
            rec = {
                "id": f"syn-{layout}-{n:04d}",
                "layout": layout,
                "patient": f"{r.choice(LAST)}, {r.choice(FIRST)}",
                "dob": f"{r.randint(1,12):02d}/{r.randint(1,28):02d}/{int(y)-age}",
                "age": age,
                "sex": r.choice(["F", "M"]),
                "collected": f"{m}/{d}/{y}",
                "collectedISO": f"{y}-{m}-{d}",
                "rows": uniq,
                "withPrevious": r.random() < 0.4,
            }
            out.write(json.dumps(rec) + "\n")
            n += 1
    print("reports", n, "draws available", len(keys))


if __name__ == "__main__":
    main()

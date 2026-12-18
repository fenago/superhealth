"""
Hetionet v1.0 license filter (docs/architecture/gnn-build-50.md §3; docs/architecture/hetionet-filter.md).

Owner rule (December 15, 2026): keep only edges whose source license is CC0, CC BY (any version) or public
domain; drop everything else; record each kept edge's source and license. Hetionet edges are TRAINING SIGNAL
ONLY: nothing from them is stored in the phone's graph, shown as a fact, or quoted in a reason.

How the rule is applied (strict):
  1. The release's own per-edge `license` attribute must be allowed (None = no license = dropped).
  2. Every source that contributed the edge (`source` or `sources`) must itself be allowed. A source's license is
     the license the release gives edges made by that source alone; a source that never appears alone is not
     allowed. So "DISEASES|DOAF" (edge says CC BY 4.0, but DOAF alone has no license) is dropped.
  CC BY-SA, CC BY-NC, CC BY-NC-SA, ODbL and custom licenses are not "CC BY" and are dropped.

Nodes: only nodes that a kept edge touches are written. A node's own license is recorded (Compound nodes are
DrugBank, CC BY-NC 4.0: their DrugBank ids are kept only as a join key to RxNorm; see the doc).

Crosswalks (optional, --xref):
  - Compound (DrugBank id) -> RxNorm RXCUI through NLM RxNav (public REST API; names and RXCUIs are public
    domain). Exact ingredient name first, then the DRUGBANK id type, preferring an ingredient (IN/MIN/PIN).
  - Disease (DOID) -> ICD-10-CM and MeSH from the Disease Ontology's doid.obo (CC0 1.0).
  - Symptom ids are already MeSH.

Reads untrusted data only as JSON/text; runs nothing from it. Run with `python3 -I`.
Usage:
  python3 -I training/health-gnn/kg/license_filter.py RAW_DIR OUT_DIR [--xref XREF_DIR]
    RAW_DIR  holds hetionet-v1.0.json.bz2 (from github.com/hetio/hetionet, hetnet/json)
    XREF_DIR holds doid.obo; RxNav answers are cached there (rxnav-cache.json)
"""
import bz2
import collections
import gzip
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request

ALLOWED = re.compile(r"^(CC0( 1\.0)?|CC BY( \d\.\d)?|public domain)$", re.I)


def allowed(lic):
    return bool(lic) and bool(ALLOWED.match(lic.strip()))


def sources_of(d):
    if "sources" in d:
        return list(d["sources"])
    return [d["source"]] if d.get("source") else []


def kind_abbrev(metaedges, a, rel, b):
    return metaedges.get((a, rel, b), f"{a}-{rel}-{b}")


def rxnav(path, cache):
    if path in cache:
        return cache[path]
    url = "https://rxnav.nlm.nih.gov/REST/" + path
    for attempt in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "kg-license-filter/1.0"}), timeout=20) as r:
                out = json.load(r)
            break
        except Exception:  # network hiccup: back off and retry
            time.sleep(1 + attempt * 2)
    else:
        out = None
    cache[path] = out
    time.sleep(0.07)  # stay well under NLM's 20 requests/second
    return out


def ids_of(ans):
    try:
        return list(ans["idGroup"].get("rxnormId") or [])
    except Exception:
        return []


def rxcui_for(name, dbid, cache):
    ids = ids_of(rxnav("rxcui.json?" + urllib.parse.urlencode({"name": name, "search": 0}), cache))
    if len(ids) == 1:
        return ids[0], "name"
    cand = ids or ids_of(rxnav("rxcui.json?" + urllib.parse.urlencode({"idtype": "DRUGBANK", "id": dbid}), cache))
    best = None
    for c in cand:
        p = rxnav(f"rxcui/{c}/properties.json", cache) or {}
        tty = ((p.get("properties") or {}).get("tty")) or ""
        if tty in ("IN", "MIN", "PIN"):
            return c, "drugbank" if not ids else "name"
        best = best or c
    return (best, "drugbank-nonIN") if best else (None, None)


def read_obo(path):
    out, cur = {}, None
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.rstrip("\n")
            if line == "[Term]":
                cur = {"alt": [], "icd10cm": [], "mesh": []}
                continue
            if line.startswith("[") and line.endswith("]"):
                cur = None
                continue
            if cur is None or ": " not in line:
                continue
            k, v = line.split(": ", 1)
            if k == "id":
                out[v] = cur
            elif k == "alt_id":
                cur["alt"].append(v)
            elif k == "xref":
                x = v.split(" ")[0]
                if x.startswith("ICD10CM:"):
                    cur["icd10cm"].append(x[8:])
                elif x.startswith("MESH:"):
                    cur["mesh"].append(x[5:])
            elif k == "replaced_by":
                cur["replaced_by"] = v
    for k, v in list(out.items()):
        for a in v["alt"]:
            out.setdefault(a, v)
    return out


def main():
    args = sys.argv[1:]
    if len(args) < 2:
        print(__doc__)
        sys.exit(2)
    raw, out_dir = args[0], args[1]
    xref = args[args.index("--xref") + 1] if "--xref" in args else None
    os.makedirs(out_dir, exist_ok=True)
    t0 = time.time()
    with bz2.open(os.path.join(raw, "hetionet-v1.0.json.bz2"), "rt", encoding="utf-8") as f:
        het = json.load(f)
    metaedges = {}
    for a, b, rel, _ in het["metaedge_tuples"]:
        metaedges[(a, rel, b)] = f"{a} - {rel} - {b}"

    # 1. Each source's own license: the license on edges that source made alone.
    alone = collections.defaultdict(collections.Counter)
    for e in het["edges"]:
        s = sources_of(e["data"])
        if len(s) == 1:
            alone[s[0]][e["data"].get("license")] += 1
    src_lic = {}
    for s, c in alone.items():
        lic, _ = c.most_common(1)[0]
        src_lic[s] = lic if len(c) == 1 else f"MIXED:{dict(c)}"

    # 2. Filter edges.
    by_me = collections.defaultdict(lambda: {"kept": 0, "dropped": 0, "drop_reasons": collections.Counter()})
    by_src = collections.defaultdict(lambda: {"kept": 0, "dropped": 0, "edge_licenses": collections.Counter(), "metaedges": collections.Counter()})
    kept_edges, touched = [], set()
    for e in het["edges"]:
        a, b, d = e["source_id"], e["target_id"], e["data"]
        me = kind_abbrev(metaedges, a[0], e["kind"], b[0])
        lic = d.get("license")
        ss = sources_of(d)
        bad = [s for s in ss if not allowed(src_lic.get(s))]
        ok = allowed(lic) and ss and not bad
        rec = by_me[me]
        for s in ss:
            by_src[s]["edge_licenses"][str(lic)] += 1
            by_src[s]["metaedges"][me] += 1
            by_src[s]["kept" if ok else "dropped"] += 1
        if ok:
            rec["kept"] += 1
            kept_edges.append((a[0], str(a[1]), e["kind"], b[0], str(b[1]), "|".join(ss), lic, int(bool(d.get("unbiased")))))
            touched.add((a[0], str(a[1])))
            touched.add((b[0], str(b[1])))
        else:
            rec["dropped"] += 1
            rec["drop_reasons"]["edge license " + str(lic) if not allowed(lic) else "source " + ",".join(f"{s} ({src_lic.get(s)})" for s in bad)] += 1

    # 3. Nodes touched by kept edges.
    nodes = {}
    node_lic = collections.Counter()
    for n in het["nodes"]:
        k = (n["kind"], str(n["identifier"]))
        if k in touched:
            d = n.get("data", {})
            nodes[k] = {"name": n["name"], "source": d.get("source"), "license": d.get("license")}
            node_lic[(n["kind"], d.get("source"), d.get("license"), allowed(d.get("license")))] += 1

    # 4. Crosswalks.
    xstats = {}
    if xref:
        cache_path = os.path.join(xref, "rxnav-cache.json")
        cache = json.load(open(cache_path)) if os.path.exists(cache_path) else {}
        how = collections.Counter()
        comps = [k for k in nodes if k[0] == "Compound"]
        for i, k in enumerate(comps):
            r, h = rxcui_for(nodes[k]["name"], k[1], cache)
            nodes[k]["rxcui"] = r
            how[h or "none"] += 1
            if i % 200 == 0:
                json.dump(cache, open(cache_path, "w"))
        json.dump(cache, open(cache_path, "w"))
        xstats["compound_to_rxnorm"] = dict(how, total=len(comps))
        obo = read_obo(os.path.join(xref, "doid.obo"))
        dh = collections.Counter()
        for k in nodes:
            if k[0] != "Disease":
                continue
            t = obo.get(k[1])
            if t and t.get("replaced_by"):
                t = obo.get(t["replaced_by"], t)
            nodes[k]["icd10cm"] = sorted(set(t["icd10cm"])) if t else []
            nodes[k]["mesh"] = sorted(set(t["mesh"])) if t else []
            dh["any_icd10cm" if nodes[k]["icd10cm"] else "no_icd10cm"] += 1
            dh["any_mesh" if nodes[k]["mesh"] else "no_mesh"] += 1
            dh["total"] += 1
        xstats["disease_xrefs"] = dict(dh)
        xstats["symptom_mesh"] = sum(1 for k in nodes if k[0] == "Symptom")

    # 5. Write.
    with gzip.open(os.path.join(out_dir, "edges.tsv.gz"), "wt", encoding="utf-8") as f:
        f.write("source_kind\tsource_id\trel\ttarget_kind\ttarget_id\tsources\tlicense\tunbiased\n")
        for r in kept_edges:
            f.write("\t".join(str(x) for x in r) + "\n")
    with gzip.open(os.path.join(out_dir, "nodes.tsv.gz"), "wt", encoding="utf-8") as f:
        f.write("kind\tid\tname\tsource\tlicense\tlicense_allowed\trxcui\ticd10cm\tmesh\n")
        for (kind, nid), n in sorted(nodes.items()):
            f.write("\t".join([kind, nid, n["name"], str(n["source"]), str(n["license"]), str(int(allowed(n["license"]))), str(n.get("rxcui") or ""), ",".join(n.get("icd10cm", [])), ",".join(n.get("mesh", []))]) + "\n")
    summary = {
        "hetionet": "v1.0 (github.com/hetio/hetionet hetnet/json/hetionet-v1.0.json.bz2)",
        "rule": "keep edge iff edge license and every contributing source's own license is CC0 / CC BY (any version) / public domain",
        "edges_total": len(het["edges"]),
        "edges_kept": len(kept_edges),
        "nodes_total": len(het["nodes"]),
        "nodes_kept": len(nodes),
        "metaedges": {k: {"kept": v["kept"], "dropped": v["dropped"], "drop_reasons": dict(v["drop_reasons"].most_common(6))} for k, v in sorted(by_me.items())},
        "sources": {s: {"license": src_lic.get(s), "allowed": allowed(src_lic.get(s)), "kept": v["kept"], "dropped": v["dropped"], "edge_licenses": dict(v["edge_licenses"]), "metaedges": dict(v["metaedges"])} for s, v in sorted(by_src.items())},
        "node_licenses": [{"kind": k[0], "source": k[1], "license": k[2], "allowed": k[3], "nodes": c} for k, c in sorted(node_lic.items(), key=str)],
        "crosswalks": xstats,
        "seconds": round(time.time() - t0, 1),
    }
    json.dump(summary, open(os.path.join(out_dir, "summary.json"), "w"), indent=1)
    print(json.dumps({k: summary[k] for k in ("edges_total", "edges_kept", "nodes_total", "nodes_kept", "crosswalks", "seconds")}, indent=1))


if __name__ == "__main__":
    main()

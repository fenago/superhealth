"""Medicine -> disease name pairs for the link head's `kg_treats` fact (v51).

From the license-filtered Hetionet (PharmacotherapyDB, CC0: compound treats / palliates disease) and the Disease
Ontology's exact synonyms (CC BY 3.0). Names only, folded, so the phone can compute the same fact from a medicine's
and a condition's names (src/data/treats-pairs.json). Knowledge only shapes the model: these pairs are never shown as
the person's own links (gnn-build-50 §3, §7b rule 2).

  python treats_pairs.py ~/ClaudeProjects/synthea-work/hetionet OUT.json
"""
import gzip, json, re, sys

src, out = sys.argv[1], sys.argv[2]
fold = lambda s: re.sub(r'[^a-z0-9]+', ' ', s.lower()).strip()  # noqa: E731
nodes = {}
with gzip.open(f'{src}/filtered/nodes.tsv.gz', 'rt') as f:
    next(f)
    for line in f:
        c = line.rstrip('\n').split('\t')
        if c[0] in ('Compound', 'Disease'):
            nodes[c[1]] = c[2]
syn: dict[str, set] = {}
cur = None
for line in open(f'{src}/xref/doid.obo', encoding='utf8'):
    if line.startswith('id: '):
        cur = line[4:].strip()
    elif cur and line.startswith('synonym: "') and 'EXACT' in line:
        syn.setdefault(cur, set()).add(fold(line.split('"')[1]))
pairs: dict[str, set] = {}
with gzip.open(f'{src}/filtered/edges.tsv.gz', 'rt') as f:
    next(f)
    for line in f:
        c = line.rstrip('\n').split('\t')
        if c[0] == 'Compound' and c[2] in ('treats', 'palliates') and c[3] == 'Disease' and c[1] in nodes and c[4] in nodes:
            names = {fold(nodes[c[4]])} | syn.get(c[4], set())
            pairs.setdefault(fold(nodes[c[1]]), set()).update(n for n in names if len(n) >= 4)
res = {'source': 'Hetionet v1.0 PharmacotherapyDB (CC0) + Disease Ontology exact synonyms (CC BY 3.0)',
       'pairs': {k: sorted(v) for k, v in sorted(pairs.items())}}
json.dump(res, open(out, 'w'), indent=0)
print(len(pairs), 'medicines,', sum(len(v) for v in pairs.values()), 'disease names')

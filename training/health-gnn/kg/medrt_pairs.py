"""Medicine -> disease names from MED-RT "may_treat" (US VA / NLM, public domain), through NLM RxClass.

The second source for treats-pairs.json, broader than Hetionet: each medicine on the bundled Cost Plus list and in the
Hetionet file is looked up once by name (only a medicine name goes out; nothing about a person). The two are joined per medicine. Knowledge only: the pairs shape the link head's
`prior` fact and name the reason a note gives for a medicine it also names; never shown as the person's own links.

  python medrt_pairs.py CACHE_DIR src/data/costplus-prices.json src/data/treats-pairs.json OUT.json [GENERICS.json]

GENERICS.json: the generic names of the app's brand list (src/lib/kb/vocab.ts BRANDS values), as a JSON list.
"""
import json, os, re, sys, time, urllib.parse, urllib.request

cache, costplus, hetio, out = sys.argv[1:5]
extra = json.load(open(sys.argv[5])) if len(sys.argv) > 5 else []
fold = lambda s: re.sub(r'[^a-z0-9]+', ' ', s.lower()).strip()  # noqa: E731
SALT = re.compile(r'\b(hydrochloride|hcl|sodium|potassium|calcium|sulfate|succinate|tartrate|besylate|maleate|mesylate|citrate|acetate|'
                  r'phosphate|bromide|magnesium|dihydrate|monohydrate|er|xl|sr|dr|odt|extended release|delayed release)\b')
het = json.load(open(hetio))
names = set(het['pairs'])
for r in json.load(open(costplus))['rows']:
    for part in str(r[0]).split('/'):
        n = fold(SALT.sub(' ', part.lower()))
        if 3 <= len(n) <= 40:
            names.add(n)
names |= {fold(SALT.sub(' ', n.lower())) for n in extra}
# A medicine said by its base name ("fluticasone" for "fluticasone propionate"): looked up by that name too.
names |= {n.split()[0] for n in list(names) if ' ' in n and len(n.split()[0]) >= 6}
names = {n for n in names if 3 <= len(n) <= 40}
os.makedirs(cache, exist_ok=True)

def may_treat(drug: str) -> list[str]:
    f = os.path.join(cache, re.sub(r'[^a-z0-9]+', '_', drug) + '.json')
    if not os.path.exists(f):
        q = urllib.parse.urlencode({'drugName': drug, 'relaSource': 'MEDRT', 'relas': 'may_treat'})
        for attempt in range(3):
            try:
                with urllib.request.urlopen(f'https://rxnav.nlm.nih.gov/REST/rxclass/class/byDrugName.json?{q}', timeout=20) as r:
                    open(f, 'w').write(r.read().decode())
                break
            except Exception:
                time.sleep(2 + 3 * attempt)
        else:
            return []
        time.sleep(0.07)  # well under NLM's 20 requests a second
    d = json.load(open(f))
    return sorted({fold(x['rxclassMinConceptItem']['className']) for x in (d.get('rxclassDrugInfoList') or {}).get('rxclassDrugInfo', [])})

pairs, from_medrt = {}, 0
for i, n in enumerate(sorted(names)):
    m = [x for x in may_treat(n) if len(x) >= 4]
    # Both sources, each filling the other's gaps (MED-RT has no hypothyroidism for levothyroxine; Hetionet no
    # atrial fibrillation for warfarin).
    both = sorted(set(m) | set(het['pairs'].get(n, [])))
    if both:
        pairs[n] = both
    from_medrt += bool(m)
    if i % 200 == 0:
        print(i, '/', len(names), flush=True)
res = {'source': 'MED-RT may_treat via NLM RxClass (public domain); else Hetionet v1.0 PharmacotherapyDB (CC0) + Disease Ontology exact synonyms (CC BY 3.0)',
       'pairs': dict(sorted(pairs.items()))}
json.dump(res, open(out, 'w'), indent=0)
print(len(pairs), 'medicines (', from_medrt, 'from MED-RT ),', sum(len(v) for v in pairs.values()), 'disease names')

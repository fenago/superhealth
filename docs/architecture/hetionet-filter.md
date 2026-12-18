# Hetionet license filter (build 50, pre-training data)

Status: done, December 15, 2026. Read with [gnn-build-50.md](gnn-build-50.md) §3 (public knowledge graphs) and §4f.
Script: `training/health-gnn/kg/license_filter.py` (run with `python3 -I`; it reads the release as data and runs
nothing from it). Output lives outside the repo, in `../synthea-work/hetionet/` (never committed).

## 0. In plain words

Hetionet is a free, public map of medical knowledge (which medicines treat which diseases, which diseases show
which symptoms, and a lot of gene biology). The owner approved it with one rule: **keep a link only if its source
lets anyone reuse it (CC0, CC BY of any version, or public domain); drop everything else; write down where every
kept link came from.** We kept 1,008,192 of its 2,250,197 links (45%).

**These links are training signal only.** They shape the model's numbers during pre-training. Nothing from
Hetionet is stored in the phone's graph, shown as a fact, or quoted in a reason. Anything the app says as medical
knowledge comes only from the clinician-reviewed approved layer (`src/data/approved-links.ts`) and FDA labels.
Nothing here may be shown in the app without clinician approval.

## 1. What was downloaded

| Item | Value |
|---|---|
| Release | Hetionet v1.0, JSON format (the only format with per-edge licenses) |
| From | `github.com/hetio/hetionet`, `hetnet/json/hetionet-v1.0.json.bz2` (Git LFS), repo `main` at commit `8a6cc0c5` |
| Size, hash | 16.1 MB; sha256 `a342ab57e9073e6c02bb5e109d1f16917e6f933be4e5c77ebbaebfa26b984c19` |
| Also read | the repo README (license section), `describe/edges/metaedges.tsv`, and the source license table it links (`dhimmel/integrate` `licenses/README.md` at `d482033`) |
| Crosswalk inputs | Disease Ontology `doid.obo` release 2026-11-30 (repo license CC0 1.0); NLM RxNav REST answers (RxNorm names and RXCUIs are public domain), cached in `xref/rxnav-cache.json` |
| Folder | `../synthea-work/hetionet/` — `raw/` 15 MB, `xref/` 7 MB, `filtered/` 8.6 MB |

Hetionet's own content is CC0. Each source keeps its own license, and the release puts a `license` attribute on
each edge where the source has one; sources with none have no attribute.

## 2. How the rule is applied (strict)

An edge is kept only when **both**:

1. the edge's own `license` attribute is CC0, CC BY (any version) or public domain, and
2. **every** source that contributed it is itself allowed. A source's license is the license the release gives the
   edges that source made alone. A source that never appears alone, or appears alone with no license, is not allowed.

So "DISEASES | DOAF" edges are dropped even though the edge says CC BY 4.0, because DOAF alone has no license.
CC BY-SA, CC BY-NC, CC BY-NC-SA, ODbL and custom licenses are not "CC BY" and are dropped.

Nodes: only nodes a kept edge touches are written. Each node's own license is recorded too (see §5: compound nodes).

## 3. Every source, its license, kept or dropped

License = the license on the edges that source made alone in the release. "Edges" counts edges the source took
part in (an edge with two sources counts for both).

| Source | License | Allowed | Edges kept | Edges dropped | Edge types |
|---|---|---|---:|---:|---|
| NCBI gene2go | CC BY 4.0 | yes | 730,292 | 0 | gene participates in biological process / cellular component / molecular function |
| TISSUES | CC BY 4.0 | yes | 157,071 | 50,706 | anatomy expresses gene (the 50,706 dropped are shared with Bgee) |
| Reactome via Pathway Commons | CC BY 4.0 | yes | 63,631 | 0 | gene participates in pathway |
| STARGEO | CC0 1.0 | yes | 15,354 | 0 | disease up/down-regulates gene |
| WikiPathways | CC BY 3.0 | yes | 12,587 | 0 | gene participates in pathway |
| PID via Pathway Commons | CC0 1.0 | yes | 8,154 | 0 | gene participates in pathway |
| MEDLINE cooccurrence | CC0 1.0 | yes | 7,502 | 0 | disease presents symptom, localizes anatomy, resembles disease |
| Dice similarity of ECFPs | CC0 1.0 | yes | 6,486 | 0 | compound resembles compound |
| DISEASES | CC BY 4.0 | yes | 3,253 | 1,737 | disease associates gene |
| PharmacotherapyDB | CC0 1.0 | yes | 1,145 | 0 | compound treats (755) / palliates (390) disease |
| DrugCentral | CC BY 4.0 | yes | 1,029 | 0 | pharmacologic class includes compound |
| GWAS Catalog | CC BY 4.0 | yes | 852 | 432 | disease associates gene |
| DrugCentral (ChEMBL) | CC BY 4.0 | yes | 706 | 1,130 | compound binds gene |
| DrugCentral (literature) | CC BY 4.0 | yes | 97 | 85 | compound binds gene |
| BindingDB | CC BY 3.0 | yes | 65 | 144 | compound binds gene |
| DrugCentral (label) | CC BY 4.0 | yes | 17 | 51 | compound binds gene |
| DrugCentral (IUPHAR) | CC BY 4.0 | yes | 4 | 52 | compound binds gene |
| DrugCentral (KEGG DRUG) | CC BY 4.0 | yes | 2 | 23 | compound binds gene |
| Bgee | none | no | 0 | 569,424 | anatomy expresses / up- / down-regulates gene |
| LINCS L1000 | none | no | 0 | 305,530 | compound up/down-regulates gene, gene regulates gene |
| SIDER 4.1 | CC BY-NC-SA 4.0 | no | 0 | 138,944 | compound causes side effect (all of them) |
| hetio-dag | none | no | 0 | 96,237 | gene interacts gene |
| II_literature | none | no | 0 | 84,862 | gene interacts gene |
| ERC | none | no | 0 | 61,690 | gene covaries gene |
| II_binary | none | no | 0 | 27,216 | gene interacts gene |
| HI-II-14 | none | no | 0 | 13,033 | gene interacts gene |
| Lit-BM-13 | none | no | 0 | 10,140 | gene interacts gene |
| DisGeNET | ODbL 1.0 | no | 0 | 7,552 | disease associates gene |
| DrugBank (target) | CC BY-NC 4.0 | no | 0 | 4,603 | compound binds gene |
| DrugBank (enzyme) | CC BY-NC 4.0 | no | 0 | 3,216 | compound binds gene |
| HI-I-05 | none | no | 0 | 2,545 | gene interacts gene |
| ChEMBL | CC BY-SA 3.0 | no | 0 | 1,711 | compound binds gene |
| DOAF | none | no | 0 | 1,649 | disease associates gene |
| DrugBank (transporter) | CC BY-NC 4.0 | no | 0 | 1,517 | compound binds gene |
| Yu-11 | none | no | 0 | 1,106 | gene interacts gene |
| PDSP Ki | none | no | 0 | 521 | compound binds gene |
| Venkatesan-09 | none | no | 0 | 232 | gene interacts gene |
| DrugBank (carrier) | CC BY-NC 4.0 | no | 0 | 217 | compound binds gene |
| PubChem | none | no | 0 | 137 | compound binds gene |
| US Patent | none | no | 0 | 23 | compound binds gene |

The full machine-readable version (with per-source edge-license counts) is `filtered/summary.json`.

## 4. Edges kept per edge type

| Edge type (metaedge) | Kept | Dropped | Why dropped |
|---|---:|---:|---|
| Gene – participates – Biological Process | 559,504 | 0 | |
| Anatomy – expresses – Gene | 157,071 | 369,336 | Bgee: no license |
| Gene – participates – Molecular Function | 97,222 | 0 | |
| Gene – participates – Pathway | 84,372 | 0 | |
| Gene – participates – Cellular Component | 73,566 | 0 | |
| Disease – upregulates – Gene | 7,731 | 0 | |
| Disease – downregulates – Gene | 7,623 | 0 | |
| Compound – resembles – Compound | 6,486 | 0 | |
| Disease – associates – Gene | 4,052 | 8,571 | DisGeNET (ODbL) 5,940; no license 2,244; DOAF 387 |
| Disease – localizes – Anatomy | 3,602 | 0 | |
| Disease – presents – Symptom | 3,357 | 0 | |
| Pharmacologic Class – includes – Compound | 1,029 | 0 | |
| Compound – binds – Gene | 889 | 10,682 | DrugBank (CC BY-NC) 8,780; ChEMBL (CC BY-SA) 1,711; none 186; PDSP Ki 5 |
| Compound – treats – Disease | 755 | 0 | |
| Disease – resembles – Disease | 543 | 0 | |
| Compound – palliates – Disease | 390 | 0 | |
| Compound – causes – Side Effect | 0 | 138,944 | SIDER (CC BY-NC-SA) |
| Gene – regulates – Gene | 0 | 265,672 | LINCS L1000: no license |
| Gene – interacts – Gene | 0 | 147,164 | no license |
| Anatomy – downregulates – Gene | 0 | 102,240 | Bgee: no license |
| Anatomy – upregulates – Gene | 0 | 97,848 | Bgee: no license |
| Gene – covaries – Gene | 0 | 61,690 | ERC: no license |
| Compound – downregulates – Gene | 0 | 21,102 | LINCS L1000: no license |
| Compound – upregulates – Gene | 0 | 18,756 | LINCS L1000: no license |
| **All** | **1,008,192** | **1,242,005** | |

Nodes kept: 38,745 of 47,031 (every node a kept edge touches).

## 5. Node licenses, and one thing for the owner to decide

| Node kind | Source | License | Allowed by the rule | Nodes kept |
|---|---|---|---|---:|
| Gene | Entrez Gene | CC0 1.0 | yes | 18,532 |
| Biological Process | Gene Ontology | CC BY 4.0 | yes | 11,381 |
| Molecular Function | Gene Ontology | CC BY 4.0 | yes | 2,884 |
| Compound | DrugBank | **CC BY-NC 4.0** | **no** | 1,439 |
| Cellular Component | Gene Ontology | CC BY 4.0 | yes | 1,391 |
| Pathway | Reactome via Pathway Commons | CC BY 4.0 | yes | 1,308 |
| Symptom | MeSH | CC0 1.0 | yes | 415 |
| Anatomy | Uberon | CC BY 3.0 | yes | 400 |
| Pharmacologic Class | FDA via DrugCentral | CC BY 4.0 | yes | 345 |
| Pathway | WikiPathways | CC BY 3.0 | yes | 294 |
| Pathway | PID via Pathway Commons | CC0 1.0 | yes | 220 |
| Disease | Disease Ontology | CC BY 3.0 | yes | 136 |
| Side Effect | UMLS via SIDER 4.1 | CC BY-NC-SA 4.0 | no | 0 (all their edges dropped) |

**Owner decision:** the owner's rule is about edges, and the kept medicine edges (treats, palliates, resembles,
class includes, binds from DrugCentral/BindingDB) are all allowed. But the compound **nodes** come from DrugBank
(CC BY-NC 4.0): their ids (`DB00722`) are DrugBank's. We keep the DrugBank id only as a join key in the filtered
file and map every compound to an RxNorm RXCUI (public domain). **Recommendation:** L4 training should key
medicines by RXCUI and name only, and drop the DrugBank id column before anything is trained; the 55 compounds with
no RXCUI (mostly drugs not sold in the US) are dropped with it. Drug names themselves (lisinopril) are facts, not
DrugBank's expression. If the owner prefers zero DrugBank-sourced fields even as a join key, the RxNorm mapping can
be redone from names alone (1,379 of the 1,384 matches were by exact name already).

Two smaller notes for the owner's review list (both kept, following the release's own per-edge license):

- **GWAS Catalog** edges carry CC BY 4.0 in the release; the 2015 integrate table lists "custom (EBI terms)".
- **STARGEO** and **MEDLINE cooccurrence** edges carry CC0 in the release (computed by the Hetionet team); the
  integrate table lists STARGEO under "no license" (it refers to the upstream crowd annotations, not the computed
  edges). If the owner wants the stricter reading, drop these three sources: 23,708 edges, almost all disease–gene
  and disease–symptom / anatomy co-occurrence.

## 6. How the kept parts map to Super Health's kinds

Joins are done in training only. The phone's graph never receives a Hetionet node or edge.

| Hetionet | Our kind (`src/lib/health-graph/schema.ts`) | Join | Coverage |
|---|---|---|---|
| Compound (DrugBank id) | `medicine` | RxNorm RXCUI (ingredient: IN/MIN/PIN) from NLM RxNav: exact ingredient name first, then RxNav's DRUGBANK id type. The app's rows carry `rxcui` (Synthea's are clinical-drug RXCUIs, so L4 maps a row's RXCUI to its ingredient through RxNav `related?tty=IN` before the join). | 1,384 of 1,439 (96%): 1,379 by name, 5 by DrugBank id; 55 none |
| Disease (DOID) | `condition` | Disease Ontology xrefs: ICD-10-CM (matches codes printed on requisitions) and MeSH; plus the name, through EmbeddingGemma name vectors (the design's main join: the phone keys conditions by words) | ICD-10-CM for 110 of 136, MeSH for 121 of 136 |
| Symptom (MeSH id) | `symptom` | MeSH id and name | 415 of 415 |
| Pharmacologic Class (FDA EPC) | `drug_group` (approved kind) | name | 345 |
| Anatomy (Uberon), Gene, Biological Process, Cellular Component, Molecular Function, Pathway | none | not joined; context nodes for pre-training only, or dropped by L4 if they don't help | — |

| Kept edge type | Training use (priors only) |
|---|---|
| Compound – treats / palliates – Disease (1,145) | prior for medicine → condition `for` suggestions; never enough alone (gnn-build-50 §7b rule 2: a "for" needs the person's own reason) |
| Disease – presents – Symptom (3,357) | prior for condition ↔ symptom closeness |
| Disease – resembles – Disease (543), Compound – resembles – Compound (6,486) | similarity priors (search re-rank, duplicates); never a merge by themselves (§7b rule 6: no fuzzy medicine merges) |
| Pharmacologic Class – includes – Compound (1,029) | `switched to` within a class; class features for medicines |
| Disease – localizes – Anatomy (3,602) | context for condition embeddings (body area) |
| gene / pathway / GO edges (~980,000) | optional context for pre-training node embeddings; L4 may drop them to keep training small |

No side-effect edges survive (SIDER is non-commercial), which matches the design: `side effect of` is out of scope
for build 50.

## 7. Files

`../synthea-work/hetionet/filtered/`:

- `edges.tsv.gz` (8.0 MB): `source_kind, source_id, rel, target_kind, target_id, sources, license, unbiased` —
  every kept edge with its source(s) and license.
- `nodes.tsv.gz` (0.35 MB): `kind, id, name, source, license, license_allowed, rxcui, icd10cm, mesh`.
- `summary.json`: the rule, totals, per-edge-type and per-source counts, node licenses, crosswalk coverage.

Rebuild: `python3 -I training/health-gnn/kg/license_filter.py ../synthea-work/hetionet/raw ../synthea-work/hetionet/filtered --xref ../synthea-work/hetionet/xref`
(about 9 minutes, most of it RxNav lookups at under 15 per second; a second run uses the cache).

Credits (CC BY sources require attribution in the model card, L4 `MODEL_CARD.md`): Hetionet (Himmelstein et al.,
eLife 2017), NCBI gene2go / Gene Ontology Consortium, TISSUES and DISEASES (Jensen lab), Reactome, WikiPathways,
DrugCentral, BindingDB, GWAS Catalog, Uberon, Disease Ontology; RxNorm courtesy of the U.S. National Library of
Medicine (no endorsement implied).

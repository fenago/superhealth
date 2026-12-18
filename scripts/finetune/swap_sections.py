"""Build a .litertlm from an unpacked base file with some model sections taken from another unpacked file, to time one
change at a time (unpack with: litert_lm_builder.litertlm_builder_cli unpack --input X --output DIR).

python swap_sections.py <base unpack dir> <out.litertlm> [--from <other unpack dir> <model_type> ...] [--drop <model_type> ...]
A taken model_type brings its TFLiteModel and, if it has one, its TFLiteWeights section. Weights go last, in order.
Built with weights_in_model_graph=True so no section is moved. For speed tests: a swap can break the numbers (for example
the per-layer scale), so judge answers only on files that keep the export contract.
"""
import argparse, os, pathlib, tomllib
from litert_lm_builder import litertlm_builder as B

ap = argparse.ArgumentParser()
ap.add_argument('base'); ap.add_argument('out')
ap.add_argument('--from', dest='src', nargs='+', action='append', default=[]); ap.add_argument('--drop', nargs='+', default=[])
x = ap.parse_args()
load = lambda d: (pathlib.Path(d), tomllib.loads((pathlib.Path(d) / 'model.toml').read_text()))
bd, bt = load(x.base)
take = {}  # model_type -> (dir, sections)
for spec in x.src:
    d, t = load(spec[0])
    for mt in spec[1:]:
        take[mt] = (d, [s for s in t['section'] if s.get('model_type') == mt])
        if not take[mt][1]: raise SystemExit(f'{mt} not in {spec[0]}')
models, weights = [], []
def add(d, s):
    s = dict(s); s['data_path'] = str((d / s['data_path']).resolve())
    (weights if s['section_type'] == 'TFLiteWeights' else models).append(s)
done = set()
for s in bt['section']:
    mt = s.get('model_type')
    if mt in x.drop: continue
    if mt in take:
        if mt in done: continue
        done.add(mt); [add(take[mt][0], z) for z in take[mt][1]]
    else:
        add(bd, s)
for mt in take:  # model types the base did not have
    if mt not in done: [add(take[mt][0], z) for z in take[mt][1]]
def tv(v): return '"' + v + '"' if isinstance(v, str) else str(v).lower() if isinstance(v, bool) else str(v)
def entry(e): return '{ ' + ', '.join(f'{k} = {tv(v)}' for k, v in e.items()) + ' }'
lines = []
if 'system_metadata' in bt:
    lines += ['[system_metadata]', 'entries = [', *['  ' + entry(e) + ',' for e in bt['system_metadata']['entries']], ']', '']
for s in models + weights:
    lines.append('[[section]]')
    for k, v in s.items():
        lines.append(f'{k} = [' + ', '.join(entry(e) for e in v) + ']' if isinstance(v, list) else f'{k} = {tv(v)}')
    lines.append('')
toml = pathlib.Path(x.out + '.toml'); toml.write_text('\n'.join(lines))
b = B.LitertLmFileBuilder.from_toml_file(str(toml))
with open(x.out, 'wb') as f: b.build(f, weights_in_model_graph=True)
print(x.out, os.path.getsize(x.out), [s.get('model_type') or s['section_type'] for s in models + weights])

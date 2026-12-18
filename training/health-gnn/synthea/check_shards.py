"""Check generated batches against the frozen converter (used by rerun.sh).

  python3 check_shards.py SHARDS_DIR VERSION --stale        print batch ids that must be made again
  python3 check_shards.py SHARDS_DIR VERSION --expect N     exit 0 only if N batches are complete and final
"""
import json
import os
import sys

NEED = {'patient_expenses', 'encounters', 'medications', 'observations', 'careplans', 'claims', 'payer_transitions'}


def problems(d, want):
    try:
        m = json.load(open(os.path.join(d, 'manifest.json')))
    except Exception as e:  # noqa: BLE001
        return [f'no manifest ({e.__class__.__name__})']
    out = []
    if m.get('converter_version') != want:
        out.append(f"converter_version {m.get('converter_version')}")
    miss = NEED - set(m.get('csv_files') or [])
    if miss:
        out.append(f'missing csv {sorted(miss)}')
    ex = m.get('extras') or {}
    if ex.get('people') != m.get('people') or ex.get('version', 0) < 2:
        out.append(f"extras {ex.get('people')}/{m.get('people')} v{ex.get('version')}")
    for k in ('graphs', 'labels', 'extras'):
        if not any(f.startswith(k + '-') for f in os.listdir(d)):
            out.append(f'no {k} files')
    return out


def main():
    root, want = sys.argv[1], sys.argv[2]
    ids = sorted(x for x in os.listdir(root) if os.path.isdir(os.path.join(root, x)))
    if '--stale' in sys.argv:
        print(' '.join(i for i in ids if problems(os.path.join(root, i), want)))
        return 0
    n = int(sys.argv[sys.argv.index('--expect') + 1])
    bad = {i: problems(os.path.join(root, i), want) for i in ids}
    bad = {i: p for i, p in bad.items() if p}
    people = sum(json.load(open(os.path.join(root, i, 'manifest.json')))['people'] for i in ids if i not in bad)
    print(f'{len(ids)} batches, {len(ids) - len(bad)} final, {people} people with full labels')
    for i, p in bad.items():
        print(f'  {i}: {"; ".join(p)}')
    return 0 if not bad and len(ids) >= n else 1


if __name__ == '__main__':
    sys.exit(main())

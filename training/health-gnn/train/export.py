"""Export a checkpoint to the phone's weights format (gnn-build-50.md §4g): a .pgw file, its sha256, and a tiny
reference file so the TypeScript runtime (@pocket-graph/learn) can prove it computes the same numbers.

  python export.py --ckpt OUT/best.pt --shards DIR --out OUT [--report OUT/report.json] [--name health-gnn-50]

.pgw layout (little-endian):
  'PGW1' | uint32 header_bytes | header JSON (UTF-8, space-padded so the payload starts on an 8-byte boundary)
  | float16 payload: the tensors in header order, row-major
The header names every tensor with shape and element offset, the vocabularies, the feature order, the forward
recipe, the per-relation thresholds and the payload's sha256.

<name>.ref.json holds 2 small synthetic test people: their compact graph (input to features.ts), the feature rows
and edge lists this trainer built, and the outputs (node vectors, link and same-thing probabilities) computed in
float32 from the float16-rounded weights, i.e. exactly what the phone loads. Parity bar: max abs diff < 1e-3.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import random
import struct
import time

import numpy as np
import torch

import data as D
from eval import load
from model import HealthGNN

RECIPE = """x = concat(kind_emb[kind] (16), feat (24, FEAT_NAMES order), name_vec @ vproj[embedder] (64; zeros if none)) -> inp
edges: (src->dst, rel) and (dst->src, rel + N_REL); deg_inv = 1 / count(dst, rel') per edge
per layer: c[e,b] = coef[rel'_e, b] * deg_inv[e]; M[n,b,:] = sum_{e: dst_e = n} c[e,b] * h[src_e];
           agg = sum_b M[:,b,:] @ basis[b]; h = layer_norm(h + relu(self_w(h) + agg))  (eps 1e-5)
link(a,b,r) = sigmoid(sum(h_a * link_diag[r] * h_b) + link_mlp([pair_facts, onehot(r)]) + link_bias[r])
same(a,b)  = sigmoid(same_mlp([|h_a - h_b|, h_a * h_b, string_facts]))
odd(edge)  = 1 - link(edge) with every why-link (LINK_RELS) left out of the input
mlp = Linear -> ReLU -> Linear; Linear(x) = x @ weight.T + bias"""


def header_and_payload(model: HealthGNN, ck: dict, thresholds: dict | None):
    tensors, chunks, off = [], [], 0
    for name, t in model.state_dict().items():
        a = t.detach().cpu().float().numpy().astype('<f2')
        tensors.append({'name': name, 'shape': list(a.shape), 'offset': off, 'n': int(a.size)})
        chunks.append(a.tobytes()); off += a.size
    payload = b''.join(chunks)
    head = {
        'format': 'pgw/1', 'dtype': 'float16', 'model': 'health-gnn', 'version': '50.0-dev',
        'schema_rev': D.SCHEMA_REV, 'converter': ck.get('converter'), 'trained_epoch': ck['epoch'],
        'made_at': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()), 'cfg': model.cfg, 'params': model.n_params(),
        'vocab': {'kinds': D.KINDS, 'kind_id': 'index + 1; 0 = unknown', 'rels': D.RELS, 'rel_other': D.N_REL - 1,
                  'n_rel': D.N_REL, 'families': D.FAMILIES, 'family_other': 7, 'link_rels': D.LINK_RELS,
                  'link_src': {k: sorted(v) for k, v in D.LINK_SRC.items()}, 'link_dst': sorted(D.LINK_DST),
                  'same_kinds': sorted(D.SAME_KINDS), 'same_gated_off': sorted(D.SAME_GATED_OFF),
                  'embedders': D.EMBEDDERS, 'vec_dim': D.VEC_DIM},
        'features': {'node': D.FEAT_NAMES, 'link_pair': D.LINK_FACTS, 'same_pair': D.SAME_FACTS,
                     'today': '2026-12-15', 'note': 'see data.py node_features / build_person; features.ts must match'},
        'recipe': RECIPE,
        'heads_trained': {'link': True, 'same': True, 'odd': True, 'rerank': False},
        'thresholds': thresholds,
        'tensors': tensors, 'payload_sha256': hashlib.sha256(payload).hexdigest(),
    }
    return head, payload


def write_pgw(path, head, payload):
    hb = json.dumps(head, separators=(',', ':')).encode()
    hb += b' ' * ((-(8 + len(hb))) % 8)
    blob = b'PGW1' + struct.pack('<I', len(hb)) + hb + payload
    open(path, 'wb').write(blob)
    sha = hashlib.sha256(blob).hexdigest()
    open(path + '.sha256', 'w').write(f'{sha}  {os.path.basename(path)}\n')
    return sha, len(blob)


def read_pgw(path) -> HealthGNN:
    blob = open(path, 'rb').read()
    assert blob[:4] == b'PGW1'
    n = struct.unpack('<I', blob[4:8])[0]
    head = json.loads(blob[8:8 + n])
    payload = blob[8 + n:]
    assert hashlib.sha256(payload).hexdigest() == head['payload_sha256'], 'payload checksum'
    a = np.frombuffer(payload, '<f2')
    m = HealthGNN(**{k: head['cfg'][k] for k in ('d', 'bases', 'layers')})
    m.load_state_dict({t['name']: torch.from_numpy(a[t['offset']:t['offset'] + t['n']].astype(np.float32).reshape(t['shape']))
                       for t in head['tensors']})
    return m.eval()


@torch.no_grad()
def reference(model, dirs, seed, k=2):
    people = []
    for g, lab in D.iter_people(dirs, 'test', seed):
        if 15 <= len(g['nodes']) <= 60 and not any(n[D.N_SENS] for n in g['nodes']):
            p = D.build_person(g, lab, 'eval', random.Random(0))
            if p and len(p['ly']) and len(p['sy']):
                people.append((g, p))
        if len(people) == k:
            break
    out = []
    for g, p in people:
        b = D.collate([p])
        h, ll, sl = model(b)
        out.append({'graph': {k: g[k] for k in ('person', 'nodes', 'edges', 'passages', 'mentions')},
                    'inputs': {'node_ids': p['ids'], 'kind': p['kind'].tolist(), 'feat': np.round(p['feat'], 6).tolist(),
                               'src': p['src'].tolist(), 'dst': p['dst'].tolist(), 'rel': p['rel'].tolist(),
                               'link': {'a': p['la'].tolist(), 'b': p['lb'].tolist(), 'r': p['lr'].tolist(),
                                        'facts': np.round(p['lf'], 6).tolist()},
                               'same': {'a': p['sa'].tolist(), 'b': p['sb'].tolist(), 'facts': np.round(p['sf'], 6).tolist()}},
                    'outputs': {'h': np.round(h.numpy(), 6).tolist(),
                                'link_p': np.round(torch.sigmoid(ll).numpy(), 6).tolist(),
                                'same_p': np.round(torch.sigmoid(sl).numpy(), 6).tolist()}})
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--ckpt', required=True)
    ap.add_argument('--shards', action='append', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--report', default=None, help='report.json from eval.py (thresholds go in the header)')
    ap.add_argument('--name', default='health-gnn-50')
    args = ap.parse_args()
    args.out = D.out_dir(args.out)
    model, ck = load(args.ckpt, torch.device('cpu'))
    th = json.load(open(args.report))['thresholds'] if args.report else None
    head, payload = header_and_payload(model, ck, th)
    path = os.path.join(args.out, f'{args.name}.pgw')
    sha, size = write_pgw(path, head, payload)
    phone = read_pgw(path)  # what the phone will load: float16-rounded weights
    ref = reference(phone, args.shards, ck['args']['seed'])
    # round-trip + precision checks
    worst_fp16 = 0.0
    for r in ref:
        b = D.collate([D.build_person(r['graph'] | {'proofs': []}, {'labels': [], 'pairs': []}, 'eval', random.Random(0))])
        with torch.no_grad():
            h32, l32, s32 = model(b)
        worst_fp16 = max(worst_fp16, float(np.abs(torch.sigmoid(l32).numpy() - np.array(r['outputs']['link_p'])).max(initial=0)))
    json.dump({'pgw': os.path.basename(path), 'pgw_sha256': sha, 'tolerance': 1e-3, 'people': ref},
              open(os.path.join(args.out, f'{args.name}.ref.json'), 'w'), separators=(',', ':'))
    info = {'pgw': path, 'bytes': size, 'sha256': sha, 'params': model.n_params(), 'reference_people': len(ref),
            'max_abs_diff_link_p_fp32_vs_fp16_weights': round(worst_fp16, 6)}
    print(json.dumps(info, indent=1))


if __name__ == '__main__':
    main()

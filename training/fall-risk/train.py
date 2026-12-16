"""Fall-risk signal from open datasets (LTMM, GSTRIDE, HBEDB). Person-level CV, bootstrap CIs, calibration,
and a head-to-head against CDC STEADI / published cut-points. Writes ../out/metrics.json and ../out/model.json.
Run: nice -n 19 venv/bin/python -I code/train.py  (from ~/work/fall)"""
import json, sys, numpy as np, pandas as pd
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import StratifiedKFold
from sklearn.metrics import roc_auc_score, brier_score_loss

ROOT = '/home/ubuntu/work/fall'
rng = np.random.default_rng(50)
B = 2000

def boot_auc(y, s, n=B):
    y, s = np.asarray(y), np.asarray(s)
    a = []
    for _ in range(n):
        i = rng.integers(0, len(y), len(y))
        if y[i].min() == y[i].max(): continue
        a.append(roc_auc_score(y[i], s[i]))
    return [round(float(np.percentile(a, 2.5)), 3), round(float(np.percentile(a, 97.5)), 3)]

def boot_diff(y, s1, s2, n=B):
    y, s1, s2 = map(np.asarray, (y, s1, s2))
    d = []
    for _ in range(n):
        i = rng.integers(0, len(y), len(y))
        if y[i].min() == y[i].max(): continue
        d.append(roc_auc_score(y[i], s1[i]) - roc_auc_score(y[i], s2[i]))
    d = np.array(d)
    return {'mean': round(float(d.mean()), 3), 'ci95': [round(float(np.percentile(d, 2.5)), 3), round(float(np.percentile(d, 97.5)), 3)], 'p_le_0': round(float((d <= 0).mean()), 3)}

def auc_entry(y, s):
    ok = ~np.isnan(s)
    y, s = y[ok], s[ok]
    if len(set(y)) < 2: return None
    return {'n': int(len(y)), 'pos': int(y.sum()), 'auc': round(float(roc_auc_score(y, s)), 3), 'ci95': boot_auc(y, s)}

def cut_entry(y, flag):
    y, f = np.asarray(y), np.asarray(flag).astype(bool)
    tp = int((f & (y == 1)).sum()); fn = int((~f & (y == 1)).sum()); tn = int((~f & (y == 0)).sum()); fp = int((f & (y == 0)).sum())
    se = tp / max(1, tp + fn); sp = tn / max(1, tn + fp)
    return {'n': int(len(y)), 'sens': round(se, 3), 'spec': round(sp, 3), 'youden': round(se + sp - 1, 3), 'flagged': int(f.sum())}

# ---------------- LTMM
lt_feats = {d['rec'].split('_')[0]: d for d in json.load(open(f'{ROOT}/out/ltmm_feats.json'))}
x = pd.read_excel(f'{ROOT}/data/ltmm/ClinicalDemogData_COFL.xlsx', sheet_name=None)
rows = []
for sheet, faller in (('Controls', 0), ('Fallers', 1)):
    df = x[sheet]
    gcol = [c for c in df.columns if c.startswith('Gender')][0]
    for _, r in df.iterrows():
        pid = str(r['#']).strip().lower().replace('-', '')
        f = lt_feats.get(pid)
        num = lambda v: pd.to_numeric(v, errors='coerce')
        rows.append({'src': 'LTMM', 'id': pid, 'faller': faller, 'fall6m': num(r['6 Months Fall']), 'age': num(r['Age']), 'female': num(r[gcol]),
                     'height': np.nan, 'speed': num(r['base(velocity)']), 'tug': num(r['TUG']),
                     'cadence': f['cadence'] if f and f['ok'] else np.nan, 'regularity': f['regularity'] if f and f['ok'] else np.nan,
                     'symmetry': f['symmetry'] if f and f['ok'] and f['symmetry'] is not None else np.nan,
                     'speed_phone170': f['speedMs'] if f and f['ok'] else np.nan})
lt = pd.DataFrame(rows)

# ---------------- GSTRIDE
g = pd.read_excel(f'{ROOT}/data/gstride/GSTRIDE_database/Database_register.xlsx', header=1).iloc[1:]
g = g[g['ID (VNNN)'].astype(str).str.startswith('V')]
num = lambda c: pd.to_numeric(g[c], errors='coerce')
gs = pd.DataFrame({'src': 'GSTRIDE', 'id': g['ID (VNNN)'].values,
    'faller': (g['Falls during the last year - prior to test (YES/NO)'].astype(str).str.strip().str.upper() == 'YES').astype(int).values,
    'fall6m': np.nan, 'age': num('Age (years)').values, 'female': (g['Sex (M/ F)'].astype(str).str.strip().str.upper() == 'F').astype(int).values,
    'height': (num('Height (m)') * 100).values, 'speed': num('Gait speed (m/s)').values, 'tug': num('Time duration TUG test (s)').values,
    'cadence': (num('Cadence - Avg. (strides/min)') * 2).values, 'regularity': np.nan, 'symmetry': np.nan,
    'stride_cv': (num('Stride time - STD (s)') / num('Stride time - Avg. (s)')).values,
    'sppb_chair': num('Chair stand test (index)').values})
gs['speed_phone'] = gs['cadence'] / 60 * gs['height'] / 100 * 0.414
data = pd.concat([lt, gs], ignore_index=True)
data.to_csv(f'{ROOT}/out/table.csv', index=False)

M = {'datasets': {}, 'single': {}, 'cutpoints': {}, 'models': {}}
for s, d in data.groupby('src'):
    M['datasets'][s] = {'n': int(len(d)), 'fallers': int(d['faller'].sum()), 'age_mean': round(float(d['age'].mean()), 1), 'female': int(d['female'].sum())}

# ---------------- single features (higher = riskier orientation)
orient = {'speed': -1, 'speed_phone': -1, 'speed_phone170': -1, 'tug': 1, 'cadence': -1, 'regularity': -1, 'symmetry': -1, 'stride_cv': 1, 'sppb_chair': -1, 'age': 1}
for src in ['LTMM', 'GSTRIDE', 'pooled']:
    d = data if src == 'pooled' else data[data.src == src]
    y = d['faller'].values
    M['single'][src] = {k: auc_entry(y, o * d[k].values.astype(float)) for k, o in orient.items() if k in d and d[k].notna().sum() > 10}
# LTMM prospective 6-month falls (any fall in the 6 months after testing)
d = lt[lt['fall6m'].notna()]
y6 = (d['fall6m'] > 0).astype(int).values
M['single']['LTMM_fall6m'] = {k: auc_entry(y6, o * d[k].values.astype(float)) for k, o in orient.items() if k in d and d[k].notna().sum() > 10}

# ---------------- published cut-points
def cuts(d):
    out = {}
    y = d['faller'].values
    for name, f in {
        'speed_lt_1.0 (Studenski 2011; Montero-Odasso 2005)': d['speed'] < 1.0,
        'speed_lt_0.8 (app SLOW_GAIT_MS)': d['speed'] < 0.8,
        'tug_ge_12 (CDC STEADI)': d['tug'] >= 12,
        'tug_ge_13.5 (Shumway-Cook 2000)': d['tug'] >= 13.5,
        'speed_lt_1.0_or_tug_ge_12': (d['speed'] < 1.0) | (d['tug'] >= 12),
    }.items():
        ok = d['tug'].notna() & d['speed'].notna()
        out[name] = cut_entry(y[ok.values], f[ok].values)
    ok = (d['tug'].notna() & d['speed'].notna()).values
    score = ((d['speed'] < 1.0).astype(int) + (d['tug'] >= 12).astype(int)).values
    out['steadi_count_score_auc'] = auc_entry(y[ok], score[ok].astype(float))
    return out
for src in ['LTMM', 'GSTRIDE', 'pooled']:
    M['cutpoints'][src] = cuts(data if src == 'pooled' else data[data.src == src])
# speed as the phone estimates it with no walked distance (cadence x 0.414 x height), GSTRIDE has height
ok = gs['tug'].notna()
M['cutpoints']['GSTRIDE']['phone_estimated_speed_lt_1.0'] = cut_entry(gs['faller'][ok].values, (gs['speed_phone'] < 1.0)[ok].values)
M['cutpoints']['GSTRIDE']['phone_estimated_speed_lt_1.0_or_tug_ge_12'] = cut_entry(gs['faller'][ok].values, ((gs['speed_phone'] < 1.0) | (gs['tug'] >= 12))[ok].values)
okl = lt['speed_phone170'].notna()
M['cutpoints']['LTMM']['phone_estimated_speed_170cm_lt_1.0'] = cut_entry(lt['faller'][okl].values, (lt['speed_phone170'] < 1.0)[okl].values)

# ---------------- logistic regression, person-level repeated stratified CV (one row per person)
def cv_lr(d, feats, label='faller', reps=20, C=1.0):
    d = d.dropna(subset=feats + [label]).reset_index(drop=True)
    X = d[feats].values.astype(float); y = d[label].values.astype(int)
    oof = np.zeros((reps, len(y)))
    for r in range(reps):
        for tr, te in StratifiedKFold(5, shuffle=True, random_state=r).split(X, y):
            mu, sd = X[tr].mean(0), X[tr].std(0) + 1e-9
            m = LogisticRegression(C=C, max_iter=2000).fit((X[tr] - mu) / sd, y[tr])
            oof[r, te] = m.predict_proba((X[te] - mu) / sd)[:, 1]
    p = oof.mean(0)
    # calibration of out-of-fold predictions: slope/intercept via logistic regression of y on logit(p)
    lp = np.log(np.clip(p, 1e-6, 1 - 1e-6) / (1 - np.clip(p, 1e-6, 1 - 1e-6)))
    cal = LogisticRegression(C=1e6, max_iter=2000).fit(lp.reshape(-1, 1), y)
    q = pd.qcut(p, 4, labels=False, duplicates='drop')
    bins = [{'pred_mean': round(float(p[q == b].mean()), 3), 'obs_rate': round(float(y[q == b].mean()), 3), 'n': int((q == b).sum())} for b in sorted(set(q))]
    mu, sd = X.mean(0), X.std(0) + 1e-9
    full = LogisticRegression(C=C, max_iter=2000).fit((X - mu) / sd, y)
    return d, y, p, {'feats': feats, 'n': int(len(y)), 'pos': int(y.sum()), 'auc_oof': round(float(roc_auc_score(y, p)), 3), 'ci95': boot_auc(y, p),
             'brier': round(float(brier_score_loss(y, p)), 3), 'brier_base': round(float(brier_score_loss(y, np.full_like(p, y.mean()))), 3),
             'cal_slope': round(float(cal.coef_[0][0]), 2), 'cal_intercept': round(float(cal.intercept_[0]), 2), 'quartiles': bins,
             'coef_std': dict(zip(feats, [round(float(c), 3) for c in full.coef_[0]])), 'intercept': round(float(full.intercept_[0]), 3),
             'mu': dict(zip(feats, [round(float(v), 4) for v in mu])), 'sd': dict(zip(feats, [round(float(v), 4) for v in sd]))}

sets = {
    'pooled_speed_tug': (data, ['speed', 'tug']),
    'pooled_speed_tug_age_sex': (data, ['speed', 'tug', 'age', 'female']),
    'pooled_speed_tug_cadence': (data, ['speed', 'tug', 'cadence']),
    'GSTRIDE_speed_tug_cadence_stridecv': (gs, ['speed', 'tug', 'cadence', 'stride_cv']),
    'GSTRIDE_phone_speed_tug': (gs, ['speed_phone', 'tug']),
    'LTMM_speed_tug_cadence_regularity': (lt, ['speed', 'tug', 'cadence', 'regularity']),
    'LTMM_cadence_regularity_only': (lt, ['cadence', 'regularity']),
}
for name, (d, feats) in sets.items():
    dd, y, p, res = cv_lr(d, feats)
    # head-to-head against the STEADI-style count score on the same people
    score = ((dd['speed'] < 1.0).astype(int) + (dd['tug'] >= 12).astype(int)).values.astype(float) if 'speed' in feats and 'tug' in feats else None
    if score is not None:
        res['vs_steadi_count'] = boot_diff(y, p, score)
        res['steadi_count_auc_same_people'] = round(float(roc_auc_score(y, score)), 3)
    M['models'][name] = res
# external check: train on one dataset, test on the other (speed + TUG)
for a, b in (('LTMM', 'GSTRIDE'), ('GSTRIDE', 'LTMM')):
    A = data[data.src == a].dropna(subset=['speed', 'tug']); Bd = data[data.src == b].dropna(subset=['speed', 'tug'])
    mu, sd = A[['speed', 'tug']].values.mean(0), A[['speed', 'tug']].values.std(0)
    m = LogisticRegression(max_iter=2000).fit((A[['speed', 'tug']].values - mu) / sd, A['faller'])
    p = m.predict_proba((Bd[['speed', 'tug']].values - mu) / sd)[:, 1]
    sc = ((Bd['speed'] < 1.0).astype(int) + (Bd['tug'] >= 12).astype(int)).values.astype(float)
    M['models'][f'transfer_{a}_to_{b}'] = {'auc': round(float(roc_auc_score(Bd['faller'], p)), 3), 'ci95': boot_auc(Bd['faller'].values, p),
        'steadi_count_auc': round(float(roc_auc_score(Bd['faller'], sc)), 3), 'mean_pred': round(float(p.mean()), 3), 'obs_rate': round(float(Bd['faller'].mean()), 3)}

# ---------------- HBEDB: balance sway reference ranges (phone-equivalent milli-g, eyes closed, firm)
hb = pd.DataFrame(json.load(open(f'{ROOT}/out/hbedb_feats.json')))
hb = hb[hb.ok]
H = {}
for (vis, surf), d in hb.groupby(['vision', 'surface']):
    per = d.groupby('subject').agg(rms=('rmsMg', 'median'), age=('age', 'first'), falls=('falls12m', 'first'), nmed=('nmed', 'first')).reset_index()
    ent = {}
    for band, sel in {'all': per.age > 0, 'under60': per.age < 60, '60plus': per.age >= 60, '70plus': per.age >= 70}.items():
        v = per[sel]['rms'].values
        if len(v) < 5: continue
        ent[band] = {'n': int(len(v)), **{f'p{k}': round(float(np.percentile(v, k)), 2) for k in (10, 25, 50, 75, 90, 95)}}
    o = per[per.age >= 60]
    yf = (o['falls'] > 0).astype(int).values
    ent['auc_falls12m_60plus'] = auc_entry(yf, o['rms'].values.astype(float))
    ent['share_60plus_above_18mg'] = round(float((o['rms'] > 18).mean()), 3)
    H[f'{vis}_{surf}'] = ent
M['hbedb_sway_mg'] = H
json.dump(M, open(f'{ROOT}/out/metrics.json', 'w'), indent=1)
print(json.dumps(M, indent=1))

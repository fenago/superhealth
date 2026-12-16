"""Switch off what a finished model is not good enough to say (writes nulls into report.json's heads_fit).

A null threshold means the phone never shows that item. Rules, all read from the evaluation itself:
  cost_of_care       off where the median dollar error is worse than always saying the typical price
  lab_trajectory     off where the 80% range is too wide to tell a person anything (MAX_WIDTH, canonical units)
  helped_reach_goal  off unless test and held-out precision are both >= MIN_P with >= MIN_SHOWN shown held-out

  python gate_heads.py REPORT.json   (after refit_same.py, before export.py)
"""
import json, sys

MAX_WIDTH = {'a1c': 1.0, 'ldl': 60, 'egfr': 40, 'creatinine': 0.6, 'systolic_bp': 30, 'diastolic_bp': 20}
MIN_P, MIN_SHOWN = 0.75, 20

p = sys.argv[1]; rep = json.load(open(p)); fit = rep['heads_fit']
test, held = rep['sets']['test']['heads'], rep['sets']['heldout']['heads']
off = {}
def put(head, ths):
    fit.setdefault(head, {})['thresholds'] = ths; off[head] = [k for k, v in ths.items() if v is None]
put('cost_of_care', {k: 0 if v['median_abs_error_dollars'] <= v['baseline_median_abs_error'] else None for k, v in test['cost_of_care']['by_type'].items()})
put('lab_trajectory', {k: 0 if v['interval80_mean_width'] <= MAX_WIDTH[k] else None for k, v in test['lab_trajectory']['by_measure'].items()})
H, hv, was = test['helped_reach_goal']['cells'], held['helped_reach_goal']['cells'], fit['helped_reach_goal']['thresholds']
good = lambda k: k != '*' and all((c.get('precision_at_threshold') or 0) >= MIN_P for c in (H[k], hv.get(k, {}))) and hv[k].get('shown', 0) >= MIN_SHOWN  # noqa: E731
put('helped_reach_goal', {k: v if k in H and good(k) else None for k, v in was.items()})
rep['switched_off'] = off
json.dump(rep, open(p, 'w'), indent=1); print(json.dumps({h: fit[h]['thresholds'] for h in off}, indent=1))

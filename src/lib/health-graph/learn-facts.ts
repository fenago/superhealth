/**
 * The prediction heads' input rows and facts, built on the phone (mirror of the trainer's train/tasks.py: ViewInfo,
 * person_tasks). Every fact is something the phone has: its own graph, plus birth date and sex from the profile.
 * Pure (no React Native): the bun self-test checks these facts against the trainer's parity file.
 *
 * Where the phone cannot know what the trainer knew, the choice is written next to it (brand flag, horizon).
 */
import { dayNum, fold, type ModelInput } from '@/lib/pocket-graph/learn/features';
import type { HeadRow } from '@/lib/pocket-graph/learn/heads';
import type { HeadSpec } from '@/lib/pocket-graph/learn/types';
import { clearlyBefore } from './med-start';

/** Birth date ('YYYY-MM-DD' or 'YYYY') and sex from the profile; `birthDay` (a day number) wins when given. */
export type PersonInfo = { birth?: string | null; sex?: string | null; birthDay?: number | null; insurance?: string | null };

/** The profile's insurance answer (people.insurance) as the trainer's payer type; used when the graph has no coverage. */
export function payerOfInsurance(v: string | null | undefined): string | null {
  switch (v) {
    case 'medicaid':
    case 'medicare':
      return v;
    case 'employer':
    case 'marketplace':
    case 'other':
      return 'private';
    case 'none':
      return 'none_or_unknown';
    default:
      return null;
  }
}

// ---- the trainer's vocabularies (tasks.py) ----
export const LAB_GROUPS: Record<string, string[]> = {
  cbc: ['718-7', '6690-2', '789-8', '4544-3', '777-3', '787-2', '785-6', '786-4', '788-0', '32623-1', '32207-3', '20570-8'],
  lipid_panel: ['2093-3', '18262-6', '2085-9', '2571-8', '13457-7'],
  metabolic_panel: ['2339-0', '2947-0', '6298-4', '2069-3', '38483-4', '6299-2', '20565-8', '49765-1', '2951-2', '2823-3', '2160-0', '2345-7', '2075-0', '3094-0', '2028-9', '17861-6'],
  a1c: ['4548-4'],
  egfr: ['33914-3', '62238-1', '98979-8'],
  liver_panel: ['1742-6', '1920-8', '6768-6', '1975-2', '2885-2', '1751-7', '10834-0'],
  urinalysis: ['5799-2', '5794-3', '2514-8', '5803-2', '5802-4', '5811-5', '5804-0', '5792-7', '20454-5', '5770-3', '25428-4'],
  urine_albumin: ['14959-1', '9318-7', '14957-5'],
  urine_culture: ['630-4', '5769-5', '5787-7', '8247-9', '24124-0', '5821-4', '13945-1'],
  tsh: ['3016-3', '3024-7'],
  inr: ['6301-6', '34714-6', '5902-2'],
  psa: ['2857-1'],
  vitamin_b12: ['2132-9'],
  allergy_ige: [],
};
const LOINC_GROUP = new Map(Object.entries(LAB_GROUPS).flatMap(([g, cs]) => cs.map((c) => [c, g] as const)));
export const labGroup = (loinc: string | null | undefined, name = ''): string | null => (loinc && LOINC_GROUP.get(loinc)) || (name.includes('IgE') ? 'allergy_ige' : null);

export const TRAJ: Record<string, { codes: string[]; mean: number; std: number; conv?: Record<string, number>; vital?: RegExp }> = {
  a1c: { codes: ['4548-4'], mean: 6.0, std: 1.2 },
  ldl: { codes: ['18262-6', '13457-7'], mean: 110.0, std: 35.0, conv: { mmol: 38.67 } },
  egfr: { codes: ['33914-3', '62238-1', '98979-8'], mean: 80.0, std: 25.0 },
  creatinine: { codes: ['38483-4', '2160-0'], mean: 1.0, std: 0.4, conv: { umol: 1 / 88.42 } },
  systolic_bp: { codes: ['8480-6'], mean: 125.0, std: 15.0, vital: /^systolic blood pressure/i },
  diastolic_bp: { codes: ['8462-4'], mean: 80.0, std: 10.0, vital: /^diastolic blood pressure/i },
};
const TRAJ_CODE = new Map(Object.entries(TRAJ).flatMap(([m, v]) => v.codes.map((c) => [c, m] as const)));
const MED_CLASS = [
  /statin\b|simvastatin|atorvastatin|rosuvastatin|pravastatin|lovastatin/i,
  /metformin|insulin|glipizide|glyburide|glimepiride|sitagliptin|liraglutide|semaglutide|gliflozin/i,
  /pril\b|sartan\b|lisinopril|losartan/i,
  /hydrochlorothiazide|hctz|amlodipine|metoprolol|atenolol|carvedilol|nifedipine|chlorthalidone|furosemide/i,
];
export const RISK_RE: Record<string, RegExp> = {
  diabetes: /^diabetes mellitus type 2$|^diabetes$|disorder of kidney due to diabetes|diabetic|type 2 diabetes/i,
  kidney_disease: /chronic kidney disease|end-stage renal/i,
  high_blood_pressure: /hypertension|high blood pressure/i,
};
const PAYERS = ['none_or_unknown', 'medicare', 'medicaid', 'dual', 'private'];
const VITAL_RE = /^([^:]+):\s*(-?\d+(?:\.\d+)?)/;
/** The phone cannot know when the next value will come: half a year, a common recheck gap. */
const HORIZON_DAYS = 182;

function payerType(names: string[]): string {
  const t = names.join(' ').toLowerCase();
  if (!t) return 'none_or_unknown';
  if (t.includes('dual')) return 'dual';
  if (t.includes('medicaid')) return 'medicaid';
  if (t.includes('medicare')) return 'medicare';
  if (t.includes('no_insurance')) return 'none_or_unknown';
  return 'private';
}
const onehot = (v: string, vocab: string[]) => vocab.map((x) => (x === v ? 1 : 0));

/** What the heads read off the person's graph (tasks.py ViewInfo), for one day. */
export class HeadFacts {
  readonly meds: number[];
  readonly conds: number[];
  readonly visits: number[];
  readonly labs: number[];
  readonly pctx: number[];
  readonly payer5: number[];
  readonly age: number;
  /** False when the profile has no birth year: `age` is then the trainer's default, and no rule may rely on it. */
  readonly ageKnown: boolean;
  readonly female: boolean | null;
  /** Lab rows: node, lab group, day. */
  readonly labRows: { i: number; grp: string; d: number }[] = [];
  /** Measure values by day (canonical units). */
  readonly values: Record<string, [number, number][]> = {};
  readonly medFlags: number[];

  constructor(
    readonly x: ModelInput,
    readonly person: number,
    info: PersonInfo,
    readonly today: number,
  ) {
    const n = x.nodes;
    const rec = (k: string) => n.map((v, i) => (v.layer === 'record' && v.kind === k ? i : -1)).filter((i) => i >= 0);
    this.meds = rec('medicine');
    this.conds = n.map((v, i) => (v.layer === 'record' && (v.kind === 'condition' || v.kind === 'symptom') ? i : -1)).filter((i) => i >= 0);
    this.visits = rec('visit');
    this.labs = rec('lab_result');
    const cov = n.filter((v) => v.kind === 'insurance' || v.kind === 'coverage').map((v) => v.name ?? '');
    const payer = cov.length ? payerType(cov) : (payerOfInsurance(info.insurance) ?? 'none_or_unknown');
    const birth = info.birthDay ?? dayNum(info.birth ?? null);
    this.ageKnown = birth != null;
    this.female = /^f/i.test(info.sex ?? '') ? true : /^m/i.test(info.sex ?? '') ? false : null;
    this.age = birth != null ? (today - birth) / 365.25 / 100 : 0.4;
    this.payer5 = onehot(payer, PAYERS);
    const sexF = /^f/i.test(info.sex ?? '') ? 1 : 0;
    this.pctx = [this.age, sexF, ...this.payer5, ...[this.meds, this.conds, this.visits, this.labs].map((l) => Math.log1p(l.length) / 5)];
    for (const m of Object.keys(TRAJ)) this.values[m] = [];
    for (const i of this.labs) {
      const t = x.nodes[x.tid[i]];
      const code = t && t !== n[i] && t.code_system === 'loinc' ? t.code : null;
      const d = dayNum(n[i].first_on);
      const grp = labGroup(code, t && t !== n[i] ? (t.name ?? '') : '');
      if (grp && d != null) this.labRows.push({ i, grp, d });
      const m = TRAJ_CODE.get(code ?? '');
      const props = (n[i].props ?? {}) as Record<string, unknown>;
      let v = props.value;
      if (m && d != null && typeof v === 'number') {
        const unit = String(props.unit ?? '').toLowerCase();
        for (const [k, f] of Object.entries(TRAJ[m].conv ?? {})) if (unit.includes(k)) v = (v as number) * f;
        this.values[m].push([d, v as number]);
      }
    }
    for (const i of rec('vital')) {
      const d = dayNum(n[i].first_on);
      // The app saves a cuff reading as one ("Blood pressure: 128/82"); a camera estimate has its own name and never counts.
      const bp = /^blood pressure:\s*(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/i.exec(n[i].name ?? '');
      if (bp && d != null) {
        this.values.systolic_bp.push([d, parseFloat(bp[1])]);
        this.values.diastolic_bp.push([d, parseFloat(bp[2])]);
        continue;
      }
      const mm = VITAL_RE.exec(n[i].name ?? '');
      if (!mm || d == null) continue;
      for (const m of ['systolic_bp', 'diastolic_bp']) if (TRAJ[m].vital!.test(mm[1].trim())) this.values[m].push([d, parseFloat(mm[2])]);
    }
    for (const v of Object.values(this.values)) v.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const medNames = this.meds.map((i) => n[i].name ?? '').join(' | ');
    this.medFlags = MED_CLASS.map((r) => (r.test(medNames) ? 1 : 0));
  }

  /** Lab groups done in the last 12 months (missing_labs ranks only the others). */
  recentLabGroups(): Set<string> {
    return new Set(this.labRows.filter((r) => r.d > this.today - 365).map((r) => r.grp));
  }

  /** Early-risk items the person already has (the head is only for people without the condition). */
  hasRisk(item: string): boolean {
    const re = RISK_RE[item];
    return !!re && this.conds.some((i) => re.test(this.x.nodes[i].name ?? ''));
  }

  medFacts(i: number): number[] {
    const f0 = dayNum(this.x.nodes[i].first_on);
    // brand_name: the trainer's Synthea names carry "[Brand]"; phone names rarely do.
    return [...this.payer5, f0 != null ? Math.log1p(Math.max(0, this.today - f0)) / 8 : 0, (this.x.nodes[i].name ?? '').includes('[') ? 1 : 0];
  }

  /**
   * Did this medicine record clearly start after a given day? Only a stated start can say so (med-start.ts); a fill,
   * written or added date cannot. For a record without one, the medicine's stated starts on its other records speak,
   * unless some record shows it was in use earlier than those.
   */
  private startsAfter(): (med: number) => (day: string) => boolean {
    const x = this.x;
    const at = (i: number) => String(x.nodes[i].first_on ?? '');
    const said = (i: number) => (x.nodes[i].props as Record<string, unknown> | null)?.start_stated === true && !!at(i);
    const starts = new Map<number, string[]>();
    for (const i of this.meds) if (said(i)) starts.set(x.tid[i], [...(starts.get(x.tid[i]) ?? []), at(i)]);
    const usedEarlier = new Set<number>();
    for (const i of this.meds) {
      const ss = starts.get(x.tid[i]);
      if (ss && !said(i) && at(i) && !ss.some((s) => s === at(i) || clearlyBefore(s, at(i)))) usedEarlier.add(x.tid[i]);
    }
    return (i) => {
      const ss = said(i) ? [at(i)] : usedEarlier.has(x.tid[i]) ? undefined : starts.get(x.tid[i]);
      return ss ? (day) => ss.every((s) => clearlyBefore(day, s)) : () => false;
    };
  }

  /** A pair by its things: many records of one medicine and one symptom are one suggestion. */
  pairKey(r: HeadRow): string {
    return `${this.x.tid[r.a!]}|${this.x.tid[r.b!]}`;
  }

  /**
   * side_effect's rows: every medicine with every condition or symptom that began within 180 days of it, about 64 at a
   * time. A long history makes very many pairs (records are crossed, not names), so they are made as they are scored:
   * the caller can give the thread back between batches, and they are never all in memory. A batch may be empty.
   * A symptom that clearly began before the medicine's stated start is left out (`startsAfter`).
   */
  *sideEffectRows(): Generator<HeadRow[]> {
    const x = this.x;
    const startsAfter = this.startsAfter();
    const conds: { j: number; on: number; day: string; sym: number; pas: ReadonlySet<string> | undefined }[] = [];
    for (const j of this.conds) {
      const on = dayNum(x.nodes[j].first_on);
      if (on != null) conds.push({ j, on, day: String(x.nodes[j].first_on), sym: x.nodes[j].kind === 'symptom' ? 1 : 0, pas: x.passagesOf.get(x.ids[j]) });
    }
    const stated = new Map<string, Set<string>>();
    for (const e of x.edgesUsed) {
      if (e.rel !== 'for') continue;
      let s = stated.get(e.a);
      if (!s) stated.set(e.a, (s = new Set()));
      s.add(e.b);
    }
    let rows: HeadRow[] = [];
    let looked = 0;
    for (const i of this.meds) {
      const s0 = dayNum(x.nodes[i].first_on);
      if (s0 == null) continue;
      const pi = x.passagesOf.get(x.ids[i]);
      const why = stated.get(x.ids[i]);
      const after = startsAfter(i);
      for (const { j, on, day, sym, pas } of conds) {
        if (rows.length >= 64 || ++looked >= 2000) {
          yield rows;
          rows = [];
          looked = 0;
        }
        const dt = on - s0;
        if (dt < -180 || dt > 180 || after(day)) continue;
        let com = 0;
        if (pi && pas)
          for (const p of pas)
            if (pi.has(p)) {
              com = 1;
              break;
            }
        rows.push({ a: i, b: j, facts: [(Math.sign(dt) * Math.log1p(Math.abs(dt))) / 6, sym, com, why?.has(x.ids[j]) ? 1 : 0] });
      }
    }
    if (rows.length) yield rows;
  }

  /** Rows for a head (null: nothing to ask it about). */
  rows(spec: HeadSpec): HeadRow[] | null {
    const x = this.x;
    const P = this.person;
    const items = spec.items ?? [];
    switch (spec.name) {
      case 'missing_labs':
      case 'next_care_step':
      case 'er_visit_12m':
      case 'early_risk_3y':
      case 'next_question':
        return [{ a: P, facts: this.pctx }];
      case 'cost_of_care':
      case 'oop_year':
        return [{ a: P, facts: [...this.payer5, this.age] }];
      case 'where_to_go': {
        const rows = x.nodes.map((v, i) => (v.layer === 'thing' && (v.kind === 'condition' || v.kind === 'symptom') ? { a: i, facts: this.pctx } : null)).filter(Boolean) as HeadRow[];
        return rows.length ? rows : null;
      }
      case 'medicine_savings':
      case 'refill_gap': {
        const rows = this.meds.filter((i) => !x.nodes[i].ended).map((i) => ({ a: i, facts: this.medFacts(i) }));
        return rows.length ? rows : null;
      }
      case 'side_effect': {
        const rows = [...this.sideEffectRows()].flat();
        return rows.length ? rows : null;
      }
      case 'still_current': {
        // tasks.py §18: medicines and conditions with no end written, first seen 30+ days ago. Never an end date as input.
        const rows: HeadRow[] = [];
        for (const i of [...this.meds, ...this.conds]) {
          const v = x.nodes[i];
          if (v.ended || /^(resolved|inactive)$/.test(String((v.props as Record<string, unknown> | undefined)?.clinical_status ?? ''))) continue;
          const f0 = dayNum(v.first_on);
          const l0 = dayNum(v.last_on);
          if (f0 == null || this.today - f0 < 30) continue;
          rows.push({ a: i, facts: [Math.log1p(this.today - f0) / 8, l0 != null ? Math.log1p(Math.max(0, this.today - l0)) / 6 : 0, l0 != null ? 1 : 0, Math.log1p(new Set([...(x.passagesOf.get(x.ids[i]) ?? []), ...(x.tid[i] !== i ? (x.passagesOf.get(x.ids[x.tid[i]]) ?? []) : [])]).size) / 3, v.kind === 'medicine' ? 1 : 0] });
        }
        return rows.length ? rows : null;
      }
      case 'repeat_too_soon': {
        const seen = new Map<string, number[]>();
        const rows: HeadRow[] = [];
        for (const r of [...this.labRows].sort((a, b) => a.d - b.d)) {
          const prev = seen.get(r.grp);
          const vg = prev ? r.d - prev[prev.length - 1] : 0;
          (prev ?? seen.set(r.grp, []).get(r.grp)!).push(r.d);
          rows.push({ a: r.i, facts: [Math.log1p(Math.max(0, vg)) / 6, prev ? 1 : 0] });
        }
        return rows.length ? rows : null;
      }
      case 'lab_trajectory': {
        const rows: HeadRow[] = [];
        items.forEach((m, mi) => {
          const vs = this.values[m];
          const t = TRAJ[m];
          if (!vs?.length || !t) return;
          const [lastD, last] = vs[vs.length - 1];
          const slope = vs.length > 1 ? (last - vs[vs.length - 2][1]) / t.std : 0;
          rows.push({
            a: P,
            item: mi,
            facts: [(last - t.mean) / t.std, Math.log1p(Math.max(0, this.today - lastD)) / 6, Math.max(-3, Math.min(3, slope)), vs.length > 1 ? 1 : 0, Math.log1p(vs.length) / 3, Math.log1p(HORIZON_DAYS) / 6, ...this.medFlags],
          });
        });
        return rows.length ? rows : null;
      }
      case 'helped_reach_goal': {
        const sbp = this.values.systolic_bp;
        const dbp = this.values.diastolic_bp;
        const a1c = this.values.a1c;
        const aboveBp = !!(sbp.length && dbp.length && (sbp[sbp.length - 1][1] >= 140 || dbp[dbp.length - 1][1] >= 90));
        const aboveA1c = !!(a1c.length && a1c[a1c.length - 1][1] >= 7);
        if (!aboveBp && !aboveA1c) return null;
        const f = [aboveBp ? 1 : 0, aboveA1c ? 1 : 0, sbp.length ? (sbp[sbp.length - 1][1] - 125) / 15 : 0, a1c.length ? (a1c[a1c.length - 1][1] - 6) / 1.2 : 0];
        return items.map((_, i) => ({ a: P, item: i, facts: f }));
      }
      default:
        return null;
    }
  }
}

/** The named lab test's measure (for labForecast): 'A1c' → 'a1c', 'LDL cholesterol' → 'ldl'. */
export function measureOf(test: string): string | null {
  const f = fold(test);
  if (TRAJ[f.replace(/ /g, '_')]) return f.replace(/ /g, '_');
  if (/a1c|hemoglobin a1c|hba1c/.test(f)) return 'a1c';
  if (/ldl/.test(f)) return 'ldl';
  if (/egfr|filtration/.test(f)) return 'egfr';
  if (/creatinine/.test(f)) return 'creatinine';
  if (/systolic/.test(f)) return 'systolic_bp';
  if (/diastolic/.test(f)) return 'diastolic_bp';
  return null;
}

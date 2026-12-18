/**
 * Care inputs → record rows (pure: no React Native, no storage; checked by scripts/graph-gaps-visits-selftest.ts).
 * The phone side that writes them: lab-plan.ts (lab day), visit-store.ts (visit summaries), visit-prep.ts
 * (questions), care-loop.ts ("where to go"), tools/fast.tsx (stroke check), emergency.ts (the card).
 * docs/architecture/graph-coverage.md G4, G5, G6, G7, G15, G16.
 */

const DAY = 86_400_000;
const pad = (n: number) => String(n).padStart(2, '0');
/** Local YYYY-MM-DD. */
export const ymd = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/* ---------------- G4: the lab-day plan → care_orders kind lab (+ a scheduled lab_draw event) ---------------- */

/** What lab-day.ts calls a LabVisit, without importing it (so this file stays free of app data). */
export type LabPlan = {
  tests: string[];
  lab: string | null;
  place: { name: string; lat: number; lng: number; address?: string } | null;
  date: string;
  time: string | null;
  source: 'manual' | 'plan' | 'report';
};

/** The order's source_ref: the plan's test ids, chosen lab and where the plan came from, so the screen can rebuild it. */
export const LAB_DAY_REF = 'lab-day:';
export const labDayRef = (p: Pick<LabPlan, 'tests' | 'lab' | 'source' | 'time'>) => `${LAB_DAY_REF}${p.tests.join(',')}|${p.lab ?? ''}|${p.source}|${p.time ?? ''}`;
export function parseLabDayRef(ref: string | null | undefined): Pick<LabPlan, 'tests' | 'lab' | 'source' | 'time'> | null {
  if (!ref?.startsWith(LAB_DAY_REF)) return null;
  const [tests, lab, source, time] = ref.slice(LAB_DAY_REF.length).split('|');
  const ids = (tests ?? '').split(',').filter((x) => /^[a-z0-9_]+$/.test(x));
  if (!ids.length) return null;
  return { tests: ids, lab: lab || null, source: source === 'plan' || source === 'report' ? source : 'manual', time: time && /^\d{1,2}:\d{2}$/.test(time) ? time : null };
}

/** The care_orders row for a lab-day plan. `nameOf` gives each test's English name (what the graph and careOrders.closeCovered read). */
export function labDayOrder(p: LabPlan, nameOf: (id: string) => string, labName: string | null, today: string) {
  return {
    kind: 'lab' as const,
    what: p.tests.map(nameOf).join(', ').slice(0, 200),
    to_text: labName,
    ordered_on: today,
    due_by: p.date,
    state: 'open' as const,
    status: 'confirmed' as const,
    source: 'typed' as const,
    source_detail: 'lab-day',
    source_ref: labDayRef(p),
  };
}

/** When the draw is planned (local time; noon when no time was given). */
export function labDayAt(date: string, time: string | null): number {
  const [h, m] = (time && /^\d{1,2}:\d{2}$/.test(time) ? time : '12:00').split(':').map(Number);
  const [y, mo, d] = date.split('-').map(Number);
  return new Date(y, (mo || 1) - 1, d || 1, h, m).getTime();
}

/** The fasting note kept on the planned draw (English, like other record text). */
export const fastingNote = (hours: number) => (hours > 0 ? `Fasting: no food for ${hours} hours before the test` : 'No fasting needed');

/** Copy the old saved plan only if its day is today or later. */
export const planStillAhead = (date: string | null | undefined, today: string) => !!date && /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= today;

/** Words that show a report has a result for each orderable test (the plan closes when any planned test came back). */
const COVERS: Record<string, RegExp> = {
  a1c: /\ba1c\b|glycated|glycohemoglobin|hemoglobin a1/i,
  lipid: /cholesterol|\bldl\b|\bhdl\b|triglycer|lipid/i,
  cmp: /glucose|sodium|potassium|creatinine|\begfr\b|albumin|\balt\b|\bast\b|metabolic|calcium|bun\b|urea/i,
  cbc: /hemoglobin(?! a1)|hematocrit|platelet|white blood|\bwbc\b|\brbc\b|blood count|\bcbc\b/i,
  tsh: /\btsh\b|thyroid stimulating|thyrotropin/i,
  vitd: /vitamin d|25-?oh|calcidiol/i,
  b12: /\bb-?12\b|cobalamin/i,
  urine: /urinalysis|urine/i,
  sti: /chlamydia|gonorr|syphilis|\bhiv\b|\brpr\b|trichomon|herpes|hepatitis/i,
  pregnancy: /\bhcg\b|pregnan/i,
  fit: /\bfit\b|occult blood|fecal immuno/i,
};
/** Did this report (its test names) answer the plan? */
export function labDayCovered(tests: string[], reportNames: string[]): boolean {
  return tests.some((t) => {
    const re = COVERS[t];
    return !!re && reportNames.some((n) => re.test(n));
  });
}

/* ---------------- G5: Visit tool summaries → visit_summaries (+ contact_events, care_orders via you.ts saveVisit) ---------------- */

export type VisitSummary = {
  reason?: string;
  diagnosis?: string[];
  medicines?: { name: string; change: string; how?: string }[];
  tests?: string[];
  follow_up?: { what: string; when_days?: number }[];
  warning_signs?: string[];
  questions_left?: string[];
  plain?: string;
};
/** The Visit tool's old saved list item. */
export type SavedVisit = { date: number; summary: VisitSummary };

/** Follow-ups with their day (from "in N days" on the visit day), soonest first; undated ones last. */
export function followUpsDated(date: number, s: VisitSummary): { what: string; date: string | null }[] {
  return (s.follow_up ?? [])
    .filter((f) => f?.what?.trim())
    .map((f) => ({ what: f.what.trim().slice(0, 200), date: f.when_days && f.when_days > 0 ? ymd(date + f.when_days * DAY) : null }))
    .sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999'));
}

/**
 * What you.ts saveVisit takes, from a Visit tool summary. `heads` are the screen's own (translated) headings,
 * so warning signs and questions left keep their meaning in the saved summary text.
 */
export function visitInput(v: SavedVisit, raw: string, heads: { watch: string; ask: string }) {
  const s = v.summary;
  const list = (xs?: string[]) => (xs ?? []).map((x) => String(x ?? '').trim()).filter(Boolean);
  const fus = followUpsDated(v.date, s);
  const summary = [
    s.plain?.trim() || [s.reason, ...list(s.diagnosis)].filter(Boolean).join('. '),
    list(s.warning_signs).length ? `${heads.watch}:\n- ${list(s.warning_signs).join('\n- ')}` : '',
    list(s.questions_left).length ? `${heads.ask}:\n- ${list(s.questions_left).join('\n- ')}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
  return {
    summary: summary || '—',
    visitedOn: ymd(v.date),
    found: list(s.diagnosis),
    medChanges: (s.medicines ?? []).filter((m) => m?.name).map((m) => ({ name: m.name, change: m.change, ...(m.how ? { how: m.how } : {}) })),
    tests: list(s.tests),
    followUp: fus[0] ? { what: fus[0].what, ...(fus[0].date ? { date: fus[0].date } : {}) } : undefined,
    /** Follow-ups after the first: saved as their own care orders. */
    moreFollowUps: fus.slice(1),
    raw: raw.slice(0, 20_000),
  };
}

/** A visit_summaries row back into what the Visit screen lists (date and the plain words). */
export function rowToSaved(r: { visited_on: string | null; created_at: number; summary: string; follow_up?: string | null; follow_up_on?: string | null }): SavedVisit {
  const date = r.visited_on ? Date.parse(`${r.visited_on}T12:00:00`) : r.created_at;
  return { date: isNaN(date) ? r.created_at : date, summary: { plain: r.summary.split('\n\n')[0] } };
}

/** Same visit already copied? (same day and same summary words) */
export const sameVisit = (a: { visited_on: string | null; summary: string }, b: { visitedOn: string; summary: string }) =>
  a.visited_on === b.visitedOn && a.summary.trim().slice(0, 200) === b.summary.trim().slice(0, 200);

/* ---------------- G6: questions for an upcoming visit → facts kind care ---------------- */

export const VISIT_Q_REF = 'visit-q:';
/** One fact per question; the calendar event id links them to the visit. Expire a day after the visit. */
export function questionFacts(eventId: string, qs: string[], start: number | null) {
  return qs
    .map((q) => String(q ?? '').trim())
    .filter(Boolean)
    .slice(0, 20)
    .map((text) => ({
      kind: 'care' as const,
      text: text.slice(0, 500),
      promise: 'doctor' as const,
      expires_at: start ? start + DAY : null,
      status: 'confirmed' as const,
      source: 'ai' as const,
      source_detail: 'visit-prep',
      source_ref: `${VISIT_Q_REF}${eventId}`,
    }));
}
/** Facts back into the screen's question lists, by event id (in the order they were saved). */
export function questionsByEvent(rows: { text: string; source_ref?: string | null; created_at: number }[]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const r of [...rows].sort((a, b) => a.created_at - b.created_at)) {
    if (!r.source_ref?.startsWith(VISIT_Q_REF)) continue;
    (out[r.source_ref.slice(VISIT_Q_REF.length)] ??= []).push(r.text);
  }
  return out;
}

/* ---------------- G7: "where to go" → loose_facts; "how did it go?" → contact_events ---------------- */

export const PLACE_WORDS: Record<string, string> = {
  pharm: 'a pharmacy',
  chc: 'a community health center',
  tele: 'a video visit',
  retail: 'a retail clinic',
  urgent: 'urgent care',
  er: 'the emergency room',
};
/** The loose fact for a "where to go" answer. `problem` is the English problem name (or null for a nearby search). */
export function triageFact(problemId: string, problem: string | null, place: string, t: number, closed = false) {
  const where = PLACE_WORDS[place] ?? place;
  const tags = JSON.stringify(['triage', `place:${place}`, `problem:${problemId}`]);
  return {
    text: (problem ? `Asked where to go for ${problem.toLowerCase()}: ${where}` : `Looked for care nearby: ${where}`).slice(0, 300),
    happened_on: ymd(t),
    source_label: 'Where to go',
    category: 'other',
    tags: closed ? closeTags(tags) : tags,
    status: 'confirmed' as const,
    source: 'typed' as const,
    source_detail: 'triage',
  };
}
/** Tags → the screen's state: the place, and whether "how did it go?" was answered or closed. */
export function triageTags(tags: string | null | undefined): { place: string | null; problem: string | null; closed: boolean; outcome: string | null } {
  let xs: string[] = [];
  try {
    xs = JSON.parse(tags ?? '[]');
  } catch {
    xs = [];
  }
  if (!Array.isArray(xs)) xs = [];
  const val = (p: string) => xs.find((x) => typeof x === 'string' && x.startsWith(p))?.slice(p.length) ?? null;
  return { place: val('place:'), problem: val('problem:'), closed: xs.includes('closed'), outcome: val('outcome:') };
}
export function closeTags(tags: string | null | undefined, outcome?: string | null): string {
  let xs: string[] = [];
  try {
    xs = JSON.parse(tags ?? '[]');
  } catch {
    xs = [];
  }
  if (!Array.isArray(xs)) xs = [];
  xs = xs.filter((x) => x !== 'closed' && !String(x).startsWith('outcome:'));
  return JSON.stringify([...xs, 'closed', ...(outcome ? [`outcome:${outcome}`] : [])]);
}
/** "I went": the visit as a contact_events row (kind by the place we suggested). */
export function triageVisitEvent(place: string, at: number, paidDollars: number | null, problem: string | null) {
  const kind = place === 'er' ? 'er' : place === 'tele' ? 'telehealth' : 'visit';
  return {
    kind: kind as 'er' | 'telehealth' | 'visit',
    kind_detail: place === 'urgent' ? 'urgent_care' : place === 'retail' ? 'retail_clinic' : place === 'chc' ? 'clinic' : place === 'pharm' ? 'pharmacy' : null,
    at,
    state: 'done',
    cost_cents: paidDollars != null && Number.isFinite(paidDollars) && paidDollars >= 0 ? Math.round(paidDollars * 100) : null,
    reason: problem ? problem.slice(0, 200) : null,
    notes: `Went to ${PLACE_WORDS[place] ?? place} after asking where to go`,
    source: 'typed' as const,
    source_detail: 'triage-follow-up',
  };
}
/** Copy the old saved answer only if it is under 7 days old. */
export const triageFresh = (t: number | null | undefined, now: number) => !!t && now - t >= 0 && now - t < 7 * DAY;

/* ---------------- G16: the stroke check (FAST) ---------------- */

/** One record per check: a contact_events 'er' row when 911 was called, else a loose fact. Null when nothing was checked. */
export function strokeCheckRecord(i: { signs: string[]; answered: boolean; called911: boolean; lastWell: number | null; now: number; clock?: (t: number) => string }) {
  if (!i.called911 && !i.answered) return null;
  const signs = i.signs.length ? `signs: ${i.signs.join(', ')}` : 'no signs found';
  const lw = i.lastWell ? `; last known well ${i.clock ? i.clock(i.lastWell) : new Date(i.lastWell).toISOString()}` : '';
  const text = `Stroke check (FAST): ${signs}${lw}`;
  if (i.called911)
    return {
      table: 'contact_events' as const,
      row: { kind: 'er' as const, kind_detail: 'stroke_check_911', at: i.now, state: 'done', notes: `${text}; called 911`, source: 'typed' as const, source_detail: 'fast' },
    };
  return {
    table: 'loose_facts' as const,
    row: { text, happened_on: ymd(i.now), source_label: 'Stroke check', category: 'other', tags: JSON.stringify(['stroke_check', ...i.signs]), status: 'confirmed' as const, source: 'typed' as const, source_detail: 'fast' },
  };
}

/* ---------------- G15: the emergency card's own fields ---------------- */

/** The card's free-text fields that become records (name, language and the Lock Screen choice stay a setting). */
export const ICE_RECORD_FIELDS = ['devices', 'notes', 'birth', 'blood', 'insurance', 'doctor'] as const;
export type IceRecordField = (typeof ICE_RECORD_FIELDS)[number];
/** Tags on the loose fact that holds a card field (devices, notes, birth and an unreadable blood type). */
export const iceTags = (field: string) => JSON.stringify(['emergency_card', `ice:${field}`]);
export const iceFieldOf = (tags: string | null | undefined): string | null => /"ice:([a-z]+)"/.exec(tags ?? '')?.[1] ?? null;

/** Coverage kind guessed from the card's insurance words. */
export function coverageKindOf(text: string): 'medicaid' | 'medicare' | 'va' | 'tricare' | 'chip' | 'none' | 'other' {
  const s = text.toLowerCase();
  if (/medicaid|medi-cal|masshealth|tenncare|soonercare/.test(s)) return 'medicaid';
  if (/medicare/.test(s)) return 'medicare';
  if (/\bva\b|veterans/.test(s)) return 'va';
  if (/tricare/.test(s)) return 'tricare';
  if (/\bchip\b/.test(s)) return 'chip';
  if (/^(none|no insurance|uninsured|sin seguro|pa gen asirans)$/.test(s.trim())) return 'none';
  return 'other';
}

/** "Dr. Lee 555-123-4567" → name and phone. */
export function splitDoctor(text: string): { name: string; phone: string | null } {
  const m = /(\+?1?[\s.(-]*\d{3}[\s.)-]*\d{3}[\s.-]*\d{4})/.exec(text);
  const phone = m ? m[1].trim() : null;
  const name = (m ? text.replace(m[1], ' ') : text).replace(/\s+/g, ' ').replace(/[,;:\-–]+\s*$/, '').trim();
  return { name: (name || phone || '').slice(0, 200), phone };
}
const loose = (s: string) => s.toLowerCase().replace(/^dr\.?\s+|^doctor\s+/, '').replace(/[^a-z0-9]+/g, '');
/** Is this typed doctor already one of the person's doctors? */
export const knownDoctor = (typed: string, doctors: { name: string; phone?: string | null }[]) => {
  const t = splitDoctor(typed);
  const k = loose(t.name);
  const digits = (x: string | null | undefined) => (x ?? '').replace(/\D/g, '').slice(-10);
  return doctors.some((d) => (k && loose(d.name) === k) || (!!t.phone && digits(d.phone) === digits(t.phone)));
};

/** A birth date as partial ISO for people.birth_date, when the card's text is a clear date. */
export function isoBirth(text: string): string | null {
  const s = text.trim();
  let m = /^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?$/.exec(s);
  if (m) return [m[1], m[2] && pad(+m[2]), m[3] && pad(+m[3])].filter(Boolean).join('-');
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
  if (m && +m[1] <= 12 && +m[2] <= 31) return `${m[3]}-${pad(+m[1])}-${pad(+m[2])}`;
  return null;
}

/** What the card keeps in its own kv blob: only settings-like fields. */
export const iceSettings = <T extends { name: string; language: string; showOnLock: boolean }>(v: T) => ({ name: v.name, language: v.language, showOnLock: v.showOnLock });

/** Loose-fact words for a card field, so the fact reads on its own in the record and in answers. */
const ICE_PREFIX: Record<string, string> = {
  devices: 'Implanted device or equipment: ',
  notes: 'Emergency card note: ',
  birth: 'Born: ',
  blood: 'Blood type (as written): ',
};
export const iceFactText = (field: string, value: string) => `${ICE_PREFIX[field] ?? ''}${value.trim()}`.slice(0, 1000);
export const iceFactValue = (field: string, text: string) => {
  const p = ICE_PREFIX[field] ?? '';
  return p && text.startsWith(p) ? text.slice(p.length) : text;
};

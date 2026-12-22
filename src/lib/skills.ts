/**
 * Skills (version 2): every feature the AI can use, described by what it does with the person's
 * health graph (docs/architecture/graph-core.md). A skill reads points before it acts and writes
 * its result back. Anything that saves, books or drafts waits for the person's tap, and a message
 * is only ever drafted for the person to send, never sent.
 *
 * Kinds (docs/architecture/skills-map.md):
 * - answer:  reads the graph and answers, often with a visual. Writes nothing.
 * - action:  does something and writes the result back, after the person confirms.
 * - camera:  a photo goes in; suggested points and links come out through the builder.
 * - measure: runs a check on the phone; the result is saved as a dated reading.
 * - session: a live screen (visit, interpreter); its transcript or photos feed the builder.
 * - setting: changes how a screen is laid out (never health data), only after the person taps to confirm.
 *
 * New features ship as a skill here (AGENTS.md). Pure: no native modules, so
 * scripts/skills-selftest.ts checks it with bun.
 */
import { APP_FEATURES, appFeature, suggestFeatures, type Pillar } from '@/lib/app-features';
import type { PointKind } from '@/lib/health-graph/schema';

export type SkillKind = 'answer' | 'action' | 'camera' | 'measure' | 'session' | 'setting';

/** The point kinds of the graph (graph-core.md §3). 'approved' is the read-only approved layer. One list, in the health schema (graph-db-v3 §3). */
export type { PointKind };

export type Skill = {
  id: string; // the feature id (features.ts, app-features.ts)
  kind: SkillKind;
  promise: Pillar;
  route: string;
  title: string;
  when: string; // when it fits, for the picker and the model
  reads: PointKind[];
  writes: PointKind[];
  /** The person taps to confirm before anything is saved, booked or drafted. */
  confirm: boolean;
  /**
   * Public facts saved without a tap because they are not about the person: only 'price' (what a
   * store charges for their medicine, dated). Never a health fact, never a message.
   */
  autoSaves?: PointKind[];
  /** Drafts a letter, email or script for the person to send or say. The app never sends it. */
  drafts?: boolean;
  /** The read-only functions it uses (sensor-tools.ts). */
  tools?: string[];
  /** Parked: kept, but not offered by the picker. */
  parked?: boolean;
};

type Def = { reads: PointKind[]; writes?: PointKind[]; autoSaves?: PointKind[]; tools?: string[]; drafts?: boolean; parked?: boolean };

const ANSWER: Record<string, Def> = {
  interactions: { reads: ['medicine', 'supplement', 'allergy', 'condition', 'approved'], tools: ['get_medicines', 'lookup_medicine', 'find_in_records'] },
  explain: { reads: ['document', 'coverage', 'bill', 'approved'], tools: ['health_topic'] },
  lookups: { reads: ['medicine', 'doctor'], tools: ['check_drug_recalls', 'lookup_medicine', 'find_doctor'] },
  // + check_result_range (record-tools.ts): above, below or inside the report's range, said in code.
  labresults: { reads: ['lab_result', 'lab_report', 'condition', 'supplement', 'approved'], tools: ['explain_lab_test', 'check_result_range'] },
  // + family_screenings (family-screening.ts): screenings to ask about earlier because of relatives' history.
  prevention: { reads: ['person', 'vaccine', 'procedure', 'lab_result', 'condition', 'family_history', 'approved'], tools: ['recommended_screenings', 'family_screenings', 'graph_model_hints'] },
  labcorp: { reads: ['condition', 'lab_result', 'price', 'approved'] },
  card: { reads: ['coverage', 'document'], tools: ['check_coverage'] },
  coverage: { reads: ['person', 'coverage'], tools: ['check_coverage'] },
  triage: { reads: ['person', 'coverage', 'condition', 'symptom', 'clinic', 'doctor'], tools: ['get_location', 'find_care_nearby', 'find_care'] },
  weekly: { reads: ['medicine', 'prescription', 'lab_result', 'order', 'bill', 'series', 'fact'] },
  // + the on-phone graph model's gated hints and changes from the person's own usual (health-graph/learn.ts, build 50).
  insights: { reads: ['person', 'condition', 'medicine', 'supplement', 'lab_result', 'fact', 'vital', 'approved'], tools: ['graph_model_hints', 'phone_check_changes'] },
  brief: { reads: ['medicine', 'order', 'series', 'fact'], tools: ['get_weather', 'get_steps', 'get_reminders'] },
  wins: { reads: ['price', 'bill', 'series', 'fact'] },
  history: { reads: ['series', 'document', 'visit'] },
  week: { reads: ['series', 'fact'], tools: ['get_steps'] },
  alerts: { reads: ['person', 'condition'], tools: ['get_location', 'get_weather'] },
  triggers: { reads: ['series', 'symptom'], tools: ['get_weather', 'get_health_trends'] },
  careteam: { reads: ['doctor', 'pharmacy', 'lab', 'clinic', 'visit'] },
  // Web search with their own Firecrawl key: only the specialty and city leave the phone. Saving one goes through Add my doctor.
  findspecialist: { reads: ['person', 'doctor'] },
  // Your next step (next-steps/): ranked by fixed rules on the phone from the record; shows one button, writes nothing to it.
  // What was tapped (step_log) only orders the cards: the AI never reads it.
  nextsteps: { reads: ['person', 'condition', 'medicine', 'prescription', 'lab_result', 'vital', 'doctor', 'pharmacy', 'order', 'visit', 'price', 'approved'] },
  // Web research with their own Firecrawl key: only the words they type are sent, nothing from the record; results are shown, never saved.
  webresearch: { reads: ['person'] },
  // Fall-risk nudge (fall-risk.ts fallRiskNudge): the latest walking, chair stand, up-and-go and balance readings, changes
  // from the person's own usual and medicines linked to falls; plain words, never a percentage, never "stop a medicine".
  fallrisk: { reads: ['person', 'vital', 'medicine'] },
  // The graph doctor: runs every check on the phone and reports in plain words. Its safe fixes are undoable
  // decisions made by the check itself; anything else waits for the person on the screen (Fix / Show me).
  graphdoctor: { reads: ['medicine', 'supplement', 'condition', 'doctor', 'pharmacy', 'clinic', 'lab_result', 'lab_report', 'document', 'visit_summary'] },
  // The layered map (graph-tools/layers.ts): rings out from you or a thing, only real links, each with its reason. Writes nothing.
  graphlayers: { reads: ['person', 'medicine', 'supplement', 'condition', 'doctor', 'pharmacy', 'clinic', 'lab_result', 'lab_report', 'document', 'visit_summary', 'approved'] },
  // Search my health (the magnifying glass): finds records and tools, writes nothing (recent searches are a screen setting).
  // Food for high blood sugar (sugar-foods.ts): who it is for and the keto caution for their own medicine, worked out in
  // code. The AI writes nothing; the person's own "I'm trying this" tap on the screen saves the way they eat (eat:way fact).
  sugarfoods: { reads: ['condition', 'medicine', 'lab_result', 'fact'] },
  search_my_health: { reads: ['medicine', 'supplement', 'prescription', 'condition', 'symptom', 'allergy', 'doctor', 'pharmacy', 'clinic', 'lab', 'lab_result', 'lab_report', 'vital', 'series', 'visit', 'visit_summary', 'document', 'fact'], tools: ['find_in_records', 'check_result_range'] },
};

const ACTION: Record<string, Def> = {
  reminders: { reads: ['medicine', 'supplement', 'order'], writes: ['medicine'], tools: ['get_reminders'] },
  refills: { reads: ['prescription', 'medicine', 'pharmacy'], writes: ['prescription'], tools: ['get_medicines'] },
  cheaper: { reads: ['medicine', 'price', 'pharmacy', 'coverage', 'approved'], writes: ['price'], autoSaves: ['price'], tools: ['price_lookup', 'fair_price', 'cheaper_in_family'] },
  // + lab_tests_for_me (lab-picks.ts): what the person is due for and the three big panels, from fixed rules on their record.
  labtests: { reads: ['person', 'lab_result', 'condition', 'medicine', 'family_history', 'vital', 'price', 'order', 'approved'], writes: ['order'], tools: ['lab_tests_for_me'] },
  labday: { reads: ['order', 'lab', 'price'], writes: ['order'] },
  // Drugstore home tests (home-tests.ts, home-test-save.ts): every result is saved after a tap, from the screen or a
  // chat confirm. Body results → lab results (one row per thing measured, Invalid kept as Invalid); tap water, radon,
  // product checks, ancestry and paternity → fact records. Sensitive ones stay private and never go to a cloud AI.
  hometests: { reads: ['person', 'condition', 'symptom', 'lab_result', 'vital', 'price', 'approved'], writes: ['lab_report', 'lab_result', 'fact', 'vital'] },
  telehealth: { reads: ['coverage', 'condition', 'symptom', 'price'], writes: ['visit'] },
  nearby: { reads: ['person', 'coverage'], writes: ['clinic', 'pharmacy', 'doctor'], tools: ['get_location', 'find_care_nearby', 'find_care'] },
  visitprep: { reads: ['condition', 'symptom', 'medicine', 'supplement', 'lab_result', 'visit_summary', 'order'], writes: ['fact'] },
  report: { reads: ['person', 'condition', 'allergy', 'medicine', 'supplement', 'lab_result', 'vaccine', 'doctor'], writes: ['document'] },
  emergency: { reads: ['person', 'allergy', 'medicine', 'condition', 'doctor'], writes: ['document'] },
  call: { reads: ['bill', 'coverage', 'doctor', 'pharmacy'], writes: ['visit'], drafts: true },
  bill: { reads: ['bill', 'coverage', 'visit', 'document'], writes: ['bill'], drafts: true },
  appeal: { reads: ['coverage', 'bill', 'order', 'condition', 'document'], writes: ['document'], drafts: true },
  aid: { reads: ['person', 'bill'], writes: ['bill'], drafts: true },
  memory: { reads: ['person', 'condition', 'medicine', 'supplement', 'allergy', 'fact'], writes: ['condition', 'medicine', 'supplement', 'allergy', 'fact'] },
  interview: { reads: ['person'], writes: ['person', 'condition', 'medicine', 'supplement', 'allergy', 'coverage', 'fact'] },
  profilecheck: { reads: ['person', 'lab', 'medicine', 'condition', 'visit'], writes: ['person', 'condition', 'medicine', 'supplement', 'fact', 'doctor'] },
  // Body basics, with teeth and eyes (dental-eye.ts): visits, work done and the glasses prescription go to the graph.
  // Your life (life-basics.ts): partner, kids, pets, home, work, who they look after, as life:* facts.
  yourlife: { reads: ['person', 'fact'], writes: ['fact'] },
  // Family health history (family-history.ts): relative, illness, age at onset, as family_history rows.
  familyhistory: { reads: ['person', 'family_history'], writes: ['family_history'] },
  bodybasics: { reads: ['person', 'medicine', 'condition', 'doctor', 'visit_summary', 'procedure', 'vital', 'fact'], writes: ['person', 'vital', 'visit_summary', 'procedure', 'fact'] },
  va: { reads: ['person', 'coverage', 'medicine', 'lab_result', 'price'], writes: ['coverage'] },
  // Pasted or saved notes, read by rules first (extract.ts, reader/records.ts, reader/care-items.ts): record exports,
  // shots, family history, booked visits, orders and prior authorizations, and bills join the graph too.
  addrecord: {
    reads: ['person'],
    writes: ['lab', 'lab_report', 'lab_result', 'medicine', 'condition', 'allergy', 'doctor', 'visit', 'visit_summary', 'vaccine', 'family_history', 'order', 'bill', 'fact', 'document'],
  },
  // Bulk import: the person picks the files (that is the confirm); each becomes a document, read on the phone with no AI.
  // Hospital files come in as suggestions; lab reports wait for the lab reader's review before results are saved.
  importfiles: { reads: ['person', 'document'], writes: ['document', 'lab_result', 'medicine', 'condition', 'allergy', 'vaccine', 'procedure'] },
  recentlearned: { reads: ['person', 'lab', 'lab_report', 'medicine', 'condition', 'doctor', 'fact'], writes: ['lab_report'] },
  family: { reads: ['person'], writes: ['person'] },
  took: { reads: ['medicine'], writes: ['series'] },
  meter: { reads: ['series'], writes: ['series', 'vital'], tools: ['get_saved_readings'] },
  pharmacy: { reads: ['pharmacy', 'medicine', 'price'], writes: ['pharmacy'] },
  requestlabs: { reads: ['doctor', 'lab', 'lab_report'], writes: ['order'], drafts: true },
  adddoctor: { reads: ['doctor'], writes: ['doctor'], tools: ['find_doctor'] },
  // Food label check (food-label.ts): a Nutrition Facts panel read on the phone (or typed in the chat) checked in code
  // against allergies, medicines, conditions, labs, readings and saved preferences. Writes a food fact (looked at, or
  // "I ate this") only after the person's tap; an eaten food is linked to the sugar reading 1–3 hours after it.
  foodlabel: { reads: ['person', 'condition', 'medicine', 'allergy', 'lab_result', 'vital', 'fact'], writes: ['fact'] },
  // The Diabetes page (diabetes.ts, diabetes-plan.ts): the eating plan (carb goals, total or net, eating hours) is one
  // diabetes:plan fact, saved after the person taps Save (or Save in the chat); "Took it" logs a dose (a series point
  // per medicine). Reads conditions, medicines, A1c and sugar readings, meals eaten, shots and procedures for checkups.
  diabetes: { reads: ['person', 'condition', 'medicine', 'lab_result', 'vital', 'series', 'fact', 'vaccine', 'procedure'], writes: ['fact', 'series'] },
  // Devices and hospital records (Phase 6): watch, cuff, scale and meter readings become series points;
  // a hospital records file (FHIR) comes in as suggestions to confirm, with where each came from.
  health: { reads: ['person', 'series', 'vital'], writes: ['series', 'vital', 'lab_result', 'medicine', 'condition', 'allergy', 'vaccine', 'procedure'], tools: ['get_health_trends'] },
  // Check these: Yes / No / Not mine on the app's suggestions and possible duplicates. Each answer is a decision the
  // person taps (confirm), and each can be undone.
  checkthese: { reads: ['medicine', 'supplement', 'condition', 'doctor', 'pharmacy', 'clinic', 'lab_result', 'visit_summary', 'document'], writes: ['medicine', 'supplement', 'condition', 'doctor', 'pharmacy', 'clinic', 'lab_result'] },
  // Change history: why something is there, and Undo for a run or a decision, after the person confirms.
  graphhistory: { reads: ['document', 'visit_summary', 'medicine', 'condition', 'doctor', 'lab_result'], writes: ['medicine', 'condition', 'doctor', 'lab_result', 'document'] },
};

const CAMERA: Record<string, Def> = {
  // A pill bottle's prescriber and pharmacy become contacts linked to the medicine (found-plan.ts bottleFound).
  snap: { reads: ['person', 'doctor', 'pharmacy'], writes: ['document', 'medicine', 'supplement', 'lab_result', 'bill', 'coverage', 'visit_summary', 'procedure', 'vital', 'doctor', 'pharmacy'] },
  scan: { reads: ['medicine', 'supplement'], writes: ['medicine', 'supplement', 'document'] },
  label: { reads: ['medicine'], writes: ['medicine', 'prescription', 'document'] },
  pillscan: { reads: ['medicine', 'pharmacy', 'doctor'], writes: ['medicine', 'prescription', 'pharmacy', 'doctor', 'document'] },
  cabinet: { reads: ['medicine', 'supplement'], writes: ['medicine', 'supplement', 'document'] },
  receipt: { reads: ['medicine', 'price'], writes: ['price', 'pharmacy', 'document'] },
  labphoto: { reads: ['lab_result', 'lab', 'doctor'], writes: ['lab_report', 'lab_result', 'lab', 'doctor', 'document'] },
  plate: { reads: ['condition', 'allergy'], writes: ['fact'], parked: true },
  menu: { reads: ['condition', 'allergy'], parked: true },
};

const MEASURE: Record<string, Def> = {
  pulse: { reads: ['series', 'vital'], writes: ['series', 'vital'] }, // heart rate + HRV; camera estimates of oxygen and BP behind FINGER_ESTIMATES (on)
  // Front-camera face checks (lib/face-math.ts, modules/face-sensor). Face symmetry lives in the stroke check (fast).
  facepulse: { reads: ['series', 'vital'], writes: ['series', 'vital'] }, // 'Heart rate', source detail face_camera
  pupil: { reads: ['series', 'vital'], writes: ['series', 'vital'] }, // 'Pupil response' % constriction + latency ms
  eyecolor: { reads: ['series', 'vital', 'lab_result'], writes: ['series', 'vital'] }, // camera estimates behind CAMERA_ESTIMATES; points to a blood test
  vitalskit: { reads: ['series', 'visit'], writes: ['series', 'vital', 'document'] },
  // Also heart rate recovery after the walk: reads the camera pulse checks saved since, writes the 1-minute drop.
  walktest: { reads: ['series', 'vital'], writes: ['series'] },
  outdoors: { reads: ['series', 'vital'], writes: ['series', 'vital'] },
  steady: { reads: ['series'], writes: ['series'] },
  tapping: { reads: ['series'], writes: ['series'] },
  spiral: { reads: ['series'], writes: ['series'] },
  thinking: { reads: ['series'], writes: ['series'] },
  colorvision: { reads: ['series'], writes: ['series'] },
  sitstand: { reads: ['person', 'series'], writes: ['series'] },
  tug: { reads: ['series'], writes: ['series'] },
  scg: { reads: ['series'], writes: ['series'] },
  footfeel: { reads: ['series', 'condition'], writes: ['series'] },
  // Walking speed, cadence, step regularity and balance sway; step length from the saved Height.
  gait: { reads: ['series', 'vital'], writes: ['series'] },
  reaction: { reads: ['series'], writes: ['series'] },
  hearing: { reads: ['series'], writes: ['series'] },
  vision: { reads: ['series'], writes: ['series'] },
  night: { reads: ['series'], writes: ['series'] },
  voicecheck: { reads: ['series'], writes: ['series'] },
  lung: { reads: ['series', 'person'], writes: ['series'] },
  sleepbreath: { reads: ['series'], writes: ['series'] },
  mood: { reads: ['series'], writes: ['series'] },
  fast: { reads: ['person', 'vital'], writes: ['series', 'vital'] }, // + 'Face symmetry' vs the saved normal face (front-camera landmarks)
  fall: { reads: ['person'], writes: ['series'], tools: ['get_motion'] },
  technique: { reads: ['medicine'], writes: ['series', 'vital'] }, // the inhaler breath check saves 'Inhaler breath length'
  steps: { reads: ['series'], writes: ['series'], tools: ['get_steps'] },
  checkin: { reads: ['series', 'symptom'], writes: ['series'] },
  // Depth-sensor checks (LiDAR / body tracking, with phone-only fallbacks): readings saved as vitals.
  swelling: { reads: ['series', 'vital', 'condition'], writes: ['series', 'vital'] },
  breathing: { reads: ['series', 'vital'], writes: ['series', 'vital'] },
  range: { reads: ['series', 'vital'], writes: ['series', 'vital'] },
};

const SESSION: Record<string, Def> = {
  visit: { reads: ['doctor', 'condition', 'medicine'], writes: ['visit', 'visit_summary', 'order', 'document'] },
  translate: { reads: ['person'], writes: ['document'] },
  // A measured size (depth sensor or coin) is a 'Wound size' vital linked "for" the spot's condition.
  skin: { reads: ['document', 'symptom'], writes: ['document', 'series', 'vital'] },
  journal: { reads: ['document'], writes: ['document', 'series'] },
  handsfree: { reads: ['person'] },
  voice: { reads: ['medicine'], writes: ['medicine', 'supplement'] },
};

/** Screen settings the AI may offer to change (lib/my-care-layout.ts); the person confirms on the screen. */
const SETTING: Record<string, Def> = {
  // "Move medicines to the top of My Care": opens My Care asking "Move Medicines to the top?" (or the Arrange sheet).
  arrangecare: { reads: ['person'] },
  // Back up my record: opens the screen; the person chooses the password and where the file goes, and confirms a restore.
  // The whole record is copied as it is: the AI never sees the password or the file.
  backup: { reads: ['person', 'document'] },
};

/** Settings and displays: they stay screens, not skills. The Deep memory screen becomes the health map. */
export const NOT_SKILLS = [
  'lock',
  'simple',
  'motion',
  'widgets',
  'aisettings',
  'persona',
  'chat',
  'ask',
  'graph',
  'headsup',
  'sensors',
  'progress',
  'wrapped',
  'premiumsearch',
  // A list of the measure skills below (lib/phone-checks.ts); each check is its own skill.
  'phonechecks',
] as const;

const KINDS: [SkillKind, Record<string, Def>][] = [
  ['answer', ANSWER],
  ['action', ACTION],
  ['camera', CAMERA],
  ['measure', MEASURE],
  ['session', SESSION],
  ['setting', SETTING],
];

export const SKILLS: Skill[] = KINDS.flatMap(([kind, defs]) =>
  Object.entries(defs).flatMap(([id, d]) => {
    const f = appFeature(id);
    if (!f) return [];
    const writes = d.writes ?? [];
    return [
      {
        id,
        kind,
        promise: f.promise,
        route: f.route,
        title: f.title,
        when: f.when,
        reads: d.reads,
        writes,
        // A check the person just ran is saved by its own Save step; everything else waits for a tap.
        confirm: kind === 'setting' || (writes.length > 0 && kind !== 'measure'),
        ...(d.drafts ? { drafts: true } : {}),
        ...(d.autoSaves ? { autoSaves: d.autoSaves } : {}),
        ...(d.tools ? { tools: d.tools } : {}),
        ...(d.parked ? { parked: true } : {}),
      },
    ];
  }),
);

const BY_ID = new Map(SKILLS.map((s) => [s.id, s]));
export const getSkill = (id: string) => BY_ID.get(id);

/** Every feature the AI knows, as skill or not (the self-test checks nothing is missed). */
export const SKILL_IDS_EXPECTED = APP_FEATURES.map((f) => f.id);

// ---------- Picking the 1 to 3 skills a question needs ----------
// Phase 0: the code-side intent rules (suggestFeatures) plus word overlap with each skill's
// "when" line. Phase 3 adds EmbeddingGemma 2: the question's vector against each skill's.

const STOP = new Set(
  'a an and are can do does for from get has have how i in is it me my need not of on or so that the their they this to want wants what when where which who why will with you your about would like'.split(' '),
);
const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9áéíóúñüè ]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP.has(w));

const WHEN_WORDS = new Map(SKILLS.map((s) => [s.id, new Set(words(`${s.title} ${s.when}`))]));

export type PickOptions = {
  /** Skills close in meaning to the question (EmbeddingGemma 2 on the phone), best first. */
  meaning?: { id: string; score: number }[]; screen?: string; hub?: Pillar; lang?: string; meds?: string[]; uninsured?: boolean; max?: number;
  /**
   * The question router's confident first guess (src/lib/router/router.ts routeQuestion, kind 'skill'): it leads,
   * and the word rules and meaning above still add the rest. Never passed when the 911/988 rules fired.
   */
  router?: { id: string; p: number; alt?: { id: string; p: number }[] };
  /** How much the router's guess counts (routerWeight in router.ts: 12 when confident, less when not). */
  routerWeight?: number };

/** The best 1 to 3 skills for a question, best first. Empty when nothing fits. */
export function pickSkills(text: string, o: PickOptions = {}): Skill[] {
  const score = new Map<string, number>();
  const add = (id: string, n: number) => {
    const s = getSkill(id);
    if (s && !s.parked) score.set(id, (score.get(id) ?? 0) + n);
  };
  suggestFeatures(text, { lang: o.lang, meds: o.meds, uninsured: o.uninsured }).forEach((id, i) => add(id, 10 - i));
  const qw = words(text);
  for (const [id, ws] of WHEN_WORDS) {
    const hits = qw.filter((w) => ws.has(w) || [...ws].some((x) => x.length >= 5 && w.length >= 5 && (x.startsWith(w) || w.startsWith(x)))).length;
    if (hits) add(id, hits);
  }
  // Meaning (measured: useful only when confident). When the best skill scores 0.74 or more, the ones
  // within 0.03 of it add 3, 2, 1. Below that (e.g. chest pain → "night checks") meaning adds nothing.
  const top = o.meaning?.[0]?.score ?? 0;
  if (top >= 0.74) (o.meaning ?? []).filter((m) => m.score >= top - 0.03).slice(0, 3).forEach((m, i) => add(m.id, 3 - i));
  // Router (measured on held-out set B, scripts/question-router-selftest.ts): its guess leads; its runners-up add a little.
  if (o.router) {
    add(o.router.id, o.routerWeight ?? 12);
    (o.router.alt ?? []).filter((x) => x.p >= 0.15).forEach((x) => add(x.id, 2));
  }
  if (o.screen && score.has(o.screen)) add(o.screen, 2);
  if (o.hub) for (const id of score.keys()) if (getSkill(id)?.promise === o.hub) add(id, 1);
  return [...score.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, o.max ?? 3)
    .map(([id]) => getSkill(id)!);
}

const NAMES: Partial<Record<PointKind, string>> = { approved: 'approved health pages', series: 'saved readings', visit_summary: 'visit notes', lab_result: 'lab results', lab_report: 'lab reports', order: 'orders and referrals', fact: 'notes' };
const pointName = (k: PointKind) => NAMES[k] ?? k.replace('_', ' ');

/** A few lines telling the model what the picked skills do with the person's records. */
export function skillsPrompt(skills: Skill[]): string {
  if (!skills.length) return '';
  return (
    'Skills that fit this question (offer them by id in the actions block):\n' +
    skills
      .map((s) => {
        const saves = s.writes.length ? ` Saves ${s.writes.map(pointName).join(', ')}${s.confirm ? ' after the person taps to confirm' : ''}.` : '';
        const draft = s.drafts ? ' Drafts the words for the person to send; never sends.' : '';
        return `- ${s.id} (${s.kind}): ${s.title}. Uses ${s.reads.map(pointName).join(', ')}.${saves}${draft}`;
      })
      .join('\n')
  );
}

// ---------- Settings the AI can read, never change ----------

/**
 * A setting the AI may read as a fact, so it can say honestly what it can and can't see. No skill, tool,
 * voice action or background job changes it: only the person's own tap on its screen (`screen`).
 */
export type SettingFact = {
  id: string;
  /** The screen where the person changes it (a NOT_SKILLS id). */
  screen: (typeof NOT_SKILLS)[number];
  title: string;
  defaultOn: boolean;
  /** Always true: the AI reads it, never writes it. */
  readOnly: true;
  /** What the model is told when it is on, and when it is off. */
  on: string;
  off: string;
};

export const SETTING_FACTS: readonly SettingFact[] = [
  {
    // lib/sensitive-cloud.ts. Only matters when a cloud model (the person's own key) answers.
    id: 'sensitiveToCloud',
    screen: 'aisettings',
    title: 'Let my own cloud AI see sensitive results',
    defaultOn: false,
    readOnly: true,
    on: 'The person turned on "Let my own cloud AI see sensitive results", so you may see their HIV, STD, pregnancy and drug test results. Still never put them in reminders, notifications or Home suggestions.',
    off: 'Their HIV, STD, pregnancy and drug test results stay private on the phone and are hidden from you. Never say they were not tested. If they ask, say those results stay on the phone and they can see them on the lab results screen. Do not suggest changing this setting.',
  },
];

/** The setting facts for the model, from their current values (read by the caller). Read-only. */
export function settingFactsPrompt(values: Partial<Record<string, boolean>>): string {
  const lines = SETTING_FACTS.filter((f) => f.id in values).map((f) => `- ${values[f.id] ? f.on : f.off}`);
  return lines.length ? `Settings the person chose (you can read them, never change them; only the person can, in the app):\n${lines.join('\n')}` : '';
}

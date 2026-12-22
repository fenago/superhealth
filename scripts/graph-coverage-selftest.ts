/* eslint-disable @typescript-eslint/no-require-imports */
// Graph coverage: personal health data never lives only in kv / AsyncStorage (AGENTS.md "All personal data goes
// into the graph"; docs/architecture/graph-coverage.md). Pure: reads source files, runs nothing of the app.
// Run: bun scripts/graph-coverage-selftest.ts        (add --list to print every write site and its key)
//
// 1. Every key-value write in src/ (AsyncStorage/Store .setItem, SecureStore, appendToList, multiSet, INSERT INTO kv)
//    is found, its key worked out from the source, and the key must be classified below:
//      log     routed by log-lists.ts logInfo into `entries`, which the graph reads as series points
//      web     the web build's stand-in for a SQLite table (no database, so no graph, on web)
//      setting a setting, screen state, a cache of public data, or a schedule id: not personal health data
//      gap     KNOWN personal data kept outside the graph today: a TODO, see graph-coverage.md
//    A new key that is in none of these fails. Put the data in a graph table (records.ts / points.ts read it),
//    or, if it truly is a setting, add it to SETTINGS with the reason.
// 2. Every table the graph is built from (POINT_SOURCES in graph/points.ts, the side tables and extra reads in
//    graph/store.ts loadSnapshot) is created somewhere in src/lib (repo/schema.ts or an additive *-store.ts).
// 3. Every table created in src/lib is either read by the graph or classified below (gap or not personal).

declare const process: { exit(code: number): never; argv: string[] };
const fs: { readFileSync(p: string, e: string): string; readdirSync(p: string): string[]; statSync(p: string): { isDirectory(): boolean } } = require('node:fs');
const path: { join(...p: string[]): string } = require('node:path');

let pass = 0;
let fail = 0;
const ok = (cond: unknown, msg: string) => {
  if (cond) pass++;
  else {
    fail++;
    console.log('FAIL', msg);
  }
};
const LIST = process.argv.includes('--list');
const DOC = 'docs/architecture/graph-coverage.md';

/* ------------------------------------------------------------------ classification ------------------------------------------------------------------ */

type Kind = 'log' | 'web' | 'setting' | 'gap';
/** Key pattern (a template's ${…} is written *) → kind and why. A gap's note names its row in graph-coverage.md. */
const KEYS: Record<string, [Kind, string]> = {
  'hsl-breathing-camera': ['setting', 'which camera the breathing check uses'],
  'hsl-voice-cues': ['setting', 'spoken coaching on or off'],
  // ---- log: log-lists.ts logInfo turns these lists into `entries` rows, which loadSnapshot reads as series points.
  'hsl-doses-*-*': ['log', 'dose log per person per day → entries kind dose (series per medicine)'],
  'hsl-mood-*': ['log', 'mood check-ins → entries kind mood'],
  'hsl-nights-*': ['log', 'overnight cough/snore → entries kind night'],
  'hsl-hearing-*': ['log', 'hearing screens → entries kind hearing'],
  'hsl-vision-*': ['log', 'vision checks → entries kind vision'],
  'hsl-journal-*': ['log', 'skin/healing photo journal → entries kind journal'],
  'hsl-wins': ['log', 'wins and money saved → entries kind win (person "me" only: G8)'],
  // These three are logs but fixed to person "me", so another family member's never reach their graph.
  'hsl-checkins': ['log', 'evening check-ins for "me" → entries kind checkin (G8 fixed: others use hsl-checkins-<pid>)'],
  'hsl-checkins-*': ['log', 'a family member\'s evening check-ins → entries kind checkin, their person'],
  'hsl-readings': ['web', 'web: BP/sugar list (native saves vitals rows per person; G9 fixed, old list copied then removed)'],
  'hsl-refills': ['web', 'web: refills (phones: prescriptions rows; G2 fixed, copied once then removed; db.ts still routes it so the copy can read old rows)'],

  // ---- gap: personal health or care data kept only in kv (TODO, ranked in graph-coverage.md).
  'hsl-body-*': ['setting', 'body units choice on phones (records are the only copy, G1 fixed); the whole blob is the web stand-in'],
  'hsl-lab-history': ['web', 'web: typed lab results (native saves lab_results rows; G3 fixed, old list copied once)'],
  'hsl-lab-history-*': ['web', 'web: typed lab results for other people (native: lab_results)'],
  'hsl-lab-visit': ['web', 'web: lab-day plan (phones: care_orders + contact_events; G4 fixed)'],
  'hsl-visits': ['web', 'web: visit summaries (phones: visit_summaries + contact_events; G5 fixed)'],
  'hsl-visit-questions': ['web', 'web: visit questions (phones: facts kind care; G6 fixed)'],
  'hsl-last-triage': ['web', 'web: last where-to-go answer (phones: loose_facts + contact_events; G7 fixed)'],
  'hsl-zip': ['web', 'web: ZIP (phones: people.zip; G11 fixed)'],
  'hsl-needs-v1': ['web', 'web: needs (phones: facts kind goal with promise; G12 fixed)'],
  'hsl-step-goal': ['web', 'web: step goal (phones: goal fact; G13 fixed)'],
  'hsl-ice-*': ['setting', 'emergency card name, language, Lock Screen choice (record holds the rest; G15 fixed); whole card on web'],
  'hsl-fast-last-well': ['setting', 'live stroke-check screen state (the check itself is saved as contact_events/loose_facts; G16 fixed)'],
  'hsl-pulse': ['web', 'web: pulse history (phones read vitals; G17 fixed)'],
  'hsl-pharmacy': ['web', 'web: chosen pharmacy (phones: care_contacts; G18 fixed)'],
  'hsl-start-answered-v1': ['setting', 'which start questions were shown (none answers go to answered_none; G19 fixed)'],
  'hsl-health-got-v1': ['setting', 'which health-store kinds were imported (readings themselves are vitals; G20)'],
  'hsl-invite-v1': ['setting', 'which profile questions were shown (none answers go to answered_none; G19 fixed)'],
  'hsl-learn-prefs': ['setting', 'what the app may learn: a privacy preference (G21)'],

  // ---- web: no SQLite on web, so these stand in for the table named.
  'hsl-profile': ['web', 'web: people/conditions/medications/allergies/lab_results (profile.ts saveForm)'],
  'hsl-profile-*': ['web', 'web: the same, other people'],
  'hsl-blood-type-*': ['web', 'web: people.blood_type'],
  'hsl-va-*': ['web', 'web: coverages kind va'],
  'hsl-memory-*': ['web', 'web: facts and the other v2 tables (memory.ts)'],
  'hsl-my-name': ['web', 'web: people.name'],
  'hsl-people': ['web', 'web: people rows'],
  'hsl-household': ['web', 'web: household rows'],
  'hsl-you-web-v1': ['web', 'web: the You tables (vitals, vaccines, procedures, …)'],
  'hsl-you-none-web': ['web', 'web: record_none / answered_none'],
  'hsl-med-doses-web': ['web', 'web: med_doses'],
  'hsl-snap-items': ['web', 'web: snap_items'],
  'weekly:reviews-web': ['web', 'web: weekly_reviews (derived from the graph, not an input)'],

  // ---- setting: settings, screen state, caches of public data, schedule ids, secrets in the Keychain.
  'hsl-lang': ['setting', 'app language'],
  'hsl-theme-v2': ['setting', 'light/dark'],
  'hsl-motion': ['setting', 'reduce motion'],
  'hsl-eggs-v1': ['setting', 'hidden surprises: which already showed, the retro day, the night card\'s last night (no health data)'],
  'hsl-simple': ['setting', 'simple mode'],
  'hsl-lock': ['setting', 'Face ID lock on/off'],
  'hsl-voice-mode': ['setting', 'voice mode prefs'],
  'hsl-error-reports': ['setting', 'send error reports on or off'],
  'hsl-report-button': ['setting', 'show the report button on or off'],
  'hsl-map-view': ['setting', 'map view choice'],
  'hsl-my-care-layout-v1': ['setting', 'Arrange My Care: section order, folded and hidden (screen state, no health data)'],
  'hsl-search-recent-*': ['setting', 'Search my health: recent search words per person (screen state; private searches are never kept, search-health.ts)'],
  'hsl-pins': ['setting', 'pinned tools on Home'],
  'hsl-person-active': ['setting', 'which person is active (screen state)'],
  'hsl-graph-on': ['setting', 'graph feature switch'],
  'hsl-graph-vectors': ['setting', 'meaning search switch'],
  'hsl-context-meter': ['setting', 'show the AI context meter'],
  'hsl-sensitive-to-cloud-v1': ['setting', 'consent: sensitive results to own cloud key (off by default)'],
  'hsl-cloud-consent-v1': ['setting', 'consent for own Google key'],
  'hsl-cloud-consent-anthropic-v1': ['setting', 'consent for own Anthropic key'],
  'hsl-cloud-consent-ollama-v1': ['setting', 'consent for own Ollama key'],
  'hsl-ack-first-run-v1': ['setting', 'one-time acknowledgement'],
  'hsl-ai-engine': ['setting', 'which AI engine'],
  'hsl-ai-device-model': ['setting', 'which on-phone model'],
  'hsl-ai-ready': ['setting', 'model downloaded flag'],
  'hsl-ai-ready-*': ['setting', 'model downloaded flag'],
  'hsl-google-key': ['setting', 'own API key (SecureStore, never in kv)'],
  'hsl-anthropic-key': ['setting', 'own API key (SecureStore)'],
  'hsl-ollama-key': ['setting', 'own API key (SecureStore)'],
  'hsl-firecrawl-key': ['setting', 'own API key (SecureStore)'],
  'superhealth.db.key': ['setting', 'database encryption key (Keychain)'],
  'hsl-persona-choice': ['setting', 'AI persona choice'],
  'hsl-persona-custom': ['setting', 'custom persona text (style, not health data)'],
  'hsl-persona-admin-cache': ['setting', 'persona file cache'],
  'hsl-persona-admin-test': ['setting', 'persona test override'],
  'hsl-models-*': ['setting', 'cloud model list cache'],
  'hsl-model-notice': ['setting', 'model change notice shown'],
  'hsl-mt-*': ['setting', 'machine translation cache (app text)'],
  'hsl-mt-google-ok': ['setting', 'translation key works'],
  'hsl-cal-choice': ['setting', 'which calendar'],
  'hsl-visit-prep-on': ['setting', 'visit prep switch'],
  'hsl-visit-prep-notifs': ['setting', 'scheduled notification ids'],
  'hsl-visit-backfill-v1-*': ['setting', 'one-time flag: visits read from already-pasted notes (the visits themselves are visit_summaries rows)'],
  'hsl-reminders': ['setting', 'scheduled reminder ids and times (the medicine times live in med_doses: see T1)'],
  'hsl-fall-on': ['setting', 'fall detection switch'],
  'hsl-trigger-warn': ['setting', 'weather warning switch'],
  'hsl-trigger-warn-day': ['setting', 'last day a warning was sent'],
  'hsl-nws-seen': ['setting', 'weather alerts already shown'],
  'hsl-nudge-snooze': ['setting', 'nudge snoozes (screen state)'],
  'hsl-next-question-hidden-*': ['setting', 'the My Care question put off and until when (screen state)'],
  'hsl-home-picks-hidden-*': ['setting', 'Home suggestions turned down and until when (screen state)'],
  'hsl-nudge-notif': ['setting', 'notification id'],
  'hsl-nudge-morning': ['setting', 'morning nudge switch'],
  'hsl-lab-arrival-last': ['setting', 'last arrival notice time'],
  'hsl-lab-fast-id': ['setting', 'fasting reminder notification id'],
  'hsl-pharmacy-last': ['setting', 'last arrival notice time'],
  'hsl-health-connected': ['setting', 'health store linked flag'],
  'hsl-health-read-at': ['setting', 'when readings were last brought in from the phone health app (the readings are vitals rows)'],
  'hsl-health-tried-at': ['setting', 'when the phone health app was last asked, even if it gave nothing'],
  'hsl-last-backup': ['setting', 'when the last backup file was made (the file itself is never kept by the app)'],
  'hsl-restored-at': ['setting', 'a backup was just restored: reminders need their alarms set again'],
  'hsl-health-last-sync': ['setting', 'last health store sync time'],
  'hsl-auth-last': ['setting', 'last sign-in method'],
  'hsl-interview-done': ['setting', 'interview finished flag (its answers are saved as records)'],
  'hsl-learn-intro-seen': ['setting', 'intro shown'],
  'hsl-start-done-v1': ['setting', 'start story finished'],
  'hsl-first-steps-v1': ['setting', 'first-steps card state (opened/done times, hidden)'],
  'hsl-first-med-v1': ['setting', 'cached first-medicine price result (public prices)'],
  'hsl-profile-checkin-v1-*': ['setting', 'check-in schedule (when asked, which ids); the answers are saved as records'],
  'hsl-today-*-*': ['setting', 'today\'s AI brief, cached for the day (made from the graph)'],
  'hsl-pills-*': ['setting', 'widget count (derived from the dose log)'],
  'hsl-events': ['setting', 'app use counters for badges'],
  'hsl-active-days': ['setting', 'days the app was used (streaks)'],
  'hsl-badges': ['setting', 'badges earned'],
  'hsl-ai-summary-queue-v1': ['setting', 'chats waiting to be summarised into chat_summaries (transient, max 5)'],
  'hsl-ai-summary-log-v1': ['setting', 'summary run times (daily cap)'],
  'hsl-nadac-v1': ['setting', 'public drug price cache'],
  'prices-file-v1': ['setting', 'weekly public price file'],
  'prices-checked-v1': ['setting', 'price file check time'],
  'labcorp-file-v1': ['setting', 'public Labcorp price file'],
  'labcorp-checked-v1': ['setting', 'check time'],
  'library-checked-v1': ['setting', 'check time'],
  'rxclass-v1': ['setting', 'public drug class cache'],
  'drugdata-costplus-v1': ['setting', 'public price cache'],
  'drugdata-nadac-v1': ['setting', 'public price cache'],
  'drugdata-shortages-v1': ['setting', 'public shortage cache'],
  'drugdata-checked-v1': ['setting', 'check time'],
  'care-data-checked': ['setting', 'check time'],
  'weekly:prefs': ['setting', 'weekly review prefs'],
  'weekly:notif': ['setting', 'notification id'],
  'graph-tools-doctor-*': ['setting', 'graph doctor summary (about the graph, derived)'],
  'graph-tools-recent-*': ['setting', 'recently opened graph items (screen state)'],
  'graph-tools-decisions-moved-v1': ['setting', 'migration flag'],
  'graph-embed-ready': ['setting', 'embedder downloaded flag'],
  'graph-embed-fallback': ['setting', 'embedder fallback flag'],
  'enc-imported-at': ['setting', 'database encryption migration flag'],
  'v1-migrated-at': ['setting', 'migration flag'],
  'schema-additive': ['setting', 'schema stamp'],
  'backfill-v29-*': ['setting', 'backfill step flags'],
  'db-imported-v1': ['setting', 'v1 import flag'],
  'hsl-lpa-unit-*': ['setting', 'Lp(a) display unit (nmol/L or mg/dL)'],
  'hsl-body-graph-*': ['setting', 'one-time flag: old body basics copied into records'],
  'hsl-readings-graph': ['setting', 'one-time flag: old readings list copied into vitals'],
  'hsl-lab-history-graph-*': ['setting', 'one-time flag: old typed lab results copied into lab_results'],
  'hsl-pharmacy-watch': ['setting', 'which care-team pharmacy row the phone watches for arrival + a generic tip (no medicine names)'],
  'hsl-refill-reminders': ['setting', 'notification ids by prescription id'],
  'hsl-visit-questions-graph': ['setting', 'one-time flag: visit questions copied into facts'],
  'hsl-steplog-graph': ['setting', 'one-time flag: step log copied into Steps vitals'],
  'hsl-steady-graph': ['setting', 'one-time flag: steadiness checks copied into vitals'],
  'hsl-ice-graph-*': ['setting', 'one-time flag: emergency card fields copied into records'],
  'hsl-snaps-graph': ['setting', 'one-time flag: skin spots and receipt prices copied'],
  'hsl-ins-under-graph-*': ['setting', 'one-time flag: high-deductible answer copied into facts'],
  'hsl-zip-graph': ['setting', 'one-time flag: ZIP copied into people.zip'],
  'hsl-start-none-graph': ['setting', 'one-time flag: start-screen none answers copied into answered_none'],
  'hsl-lab-visit-graph': ['setting', 'one-time flag: lab-day plan copied into care_orders'],
  'hsl-needs-graph': ['setting', 'one-time flag: needs copied into goal facts'],
  'hsl-refills-graph': ['setting', 'one-time flag: refills copied into prescriptions'],
  'hsl-step-goal-graph': ['setting', 'one-time flag: step goal copied into a goal fact'],
  'hsl-visits-graph': ['setting', 'one-time flag: visit summaries copied into visit_summaries'],
  'hsl-ambient-v1': ['setting', 'Outdoors/Daylight on-off switches, home as a ~150 m grid-cell center, and night cell counts used to find home (on-phone only; all daily results are vitals)'],
  'hsl-last-triage-graph': ['setting', 'one-time flag: last triage copied into loose_facts'],
  'hsl-quiet-v1': ['setting', 'ask once: until when each kind of ask (profile, Apple Health, quick checks) stays quiet after Not now (screen state)'],
};

/** Writes whose key is a parameter (wrappers): the file, why that is fine, and the wrapper calls to resolve instead. */
const DYNAMIC: Record<string, { why: string; wrappers?: string[] }> = {
  'src/lib/due-checks-load.ts': { why: 'laterKey(person): hsl-checks-later-<pid>, when the quick-checks card was put off (screen state)' },
  'src/lib/store.ts': { why: 'the Store itself (getItem/setItem/multiSet on any key)' },
  'src/app/(home,you,map,more,ask)/tools/checkin.tsx': { why: 'checkinKey(person): hsl-checkins or hsl-checkins-<pid>, both log keys routed by db.ts' },
  'src/lib/consent.ts': { why: 'useAck(key): one-time acknowledgements, keys are ACK.*' },
  'src/lib/lab-words.ts': { why: 'public health-content cache (MedlinePlus / healthfinder)' },
  'src/lib/i18n-runtime.ts': { why: 'translation cache (app text)' },
  'src/lib/library.ts': { why: 'weekly public library files (FILES keys)' },
  'src/lib/sensor-store.ts': { why: 'web stand-ins for steady_checks / symptom_days / weather_days', wrappers: ['webSet'] },
};
/** Keys only reached through a DYNAMIC file's wrapper. */
Object.assign(KEYS, {
  'hsl-steady-*': ['web', 'web: steady_checks'],
  'hsl-symptom-days-*': ['web', 'web: symptom_days'],
  'hsl-weather-days': ['web', 'web: weather_days (public weather)'],
} satisfies Record<string, [Kind, string]>);
// Database upkeep (repo/tuning.ts, repo/codes.ts): when jobs last ran and their result, no health data.
Object.assign(KEYS, {
  'db-care': ['setting', 'database upkeep state: vacuum mode, last quick_check time and result, backup file name'],
  'codes-backfill': ['setting', 'which version of the bundled code lists last coded every row'],
  'codes-backfill-at': ['setting', 'when the codes backfill last ran (the incremental pass starts there)'],
} satisfies Record<string, [Kind, string]>);

/** Tables created in src/lib that the graph does not read: personal data still to bring in (gap), or not personal. */
const TABLES: Record<string, [Kind, string]> = {
  med_doses: ['log', 'read by the graph: dose times are props on the medicine point (T1 fixed)'],
  record_none: ['log', 'read by the graph: none answers are fact points (T2 fixed)'],
  answered_none: ['log', 'read by the graph: none answers are fact points (T2 fixed)'],
  snap_items: ['setting', 'photo timeline; skin spots → conditions, paid prices → med_prices (T3 fixed)'],
  steady_checks: ['log', 'sensor detail; mirrored into Steadiness vitals (T4 fixed)'],
  weekly_reviews: ['setting', 'derived from the graph each week (an output, not an input)'],
  weather_days: ['setting', 'public weather by day, no person'],
  doc_flags: ['setting', 'the sensitive flag of a documents row (read with the document)'],
  conflicts: ['setting', 'reader disagreements waiting for the person; the chosen value lands in the record'],
  field_history: ['setting', 'undo history of record edits'],
  document_parts: ['setting', 'pages of a document; the document is the graph source'],
  graph_vectors: ['setting', 'the graph\'s own vectors'],
  kv: ['setting', 'settings and screen state (this test guards what goes in)'],
  import_jobs: ['setting', 'file import progress'],
  import_pages: ['setting', 'file import progress'],
  graph_v3: ['setting', 'graph build version per person'],
  pg_link_cache: ['setting', 'graph link cache'],
  table_changes: ['setting', 'a write count per table (triggers), so the graph reads again only the tables that changed; no health data'],
  // Self-learning loops (health-graph/self-learn.ts): what the app learned about how to serve this person, built from
  // their answers and results, which are already graph points. No record changes; erased with the person (kb/store.ts dropPerson).
  sh_learn_forecast: ['setting', 'forecasts the app showed and whether the next real result (already a lab point) landed inside'],
  sh_learn_word: ['setting', 'their words learned for search ("plaquetas" → "platelets"): search vocabulary, not a health fact'],
  sh_learn_gap: ['setting', 'words asked about that search could not find, with a count: what is NOT in the graph yet'],
  sh_learn_miss: ['setting', 'per kind of question, how many answers cited numbers not in their source: counts only'],
  sh_learn_event: ['setting', 'what the app changed on its own (switched off, learned a word, rolled back), shown so the person can undo it'],
  sh_answer: ['setting', 'labels on AI answers (Helpful, Not right, a correction, led to a step done) with the cited record refs: how to rank, not a health fact; a fact said in "What was wrong?" goes to the I noticed inbox and becomes a record on Yes'],
  sh_answer_tap: ['setting', 'which screen a button in an AI answer opened, matched later to a next step marked Done'],
  step_log: ['setting', 'which next-step cards were shown, opened, done or put off: behaviour, no names or health values; never in a prompt, a backup or sent'],
};

/* ------------------------------------------------------------------ source scan ------------------------------------------------------------------ */

function walk(dir: string, out: string[] = []): string[] {
  for (const n of fs.readdirSync(dir)) {
    const p = path.join(dir, n);
    if (fs.statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(n) && !/__selftest|\.d\.ts$/.test(n)) out.push(p);
  }
  return out;
}
const FILES = walk('src');
const SRC = new Map(FILES.map((f) => [f, fs.readFileSync(f, 'utf8')]));

/** The text of a call's first argument (or of an expression) starting at i, up to a top-level comma or close. */
function argAt(s: string, i: number): string {
  let depth = 0;
  let q = '';
  for (let j = i; j < s.length; j++) {
    const c = s[j];
    if (q) {
      if (c === '\\') j++;
      else if (c === q) q = '';
      continue;
    }
    if (c === "'" || c === '"' || c === '`') q = c;
    else if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) {
      if (depth === 0) return s.slice(i, j).trim();
      depth--;
    } else if (c === ',' && depth === 0) return s.slice(i, j).trim();
  }
  return s.slice(i).trim();
}

/** The text inside a bracket that opened just before i, up to its matching close. */
function blockAt(s: string, i: number): string {
  let depth = 0;
  let q = '';
  for (let j = i; j < s.length; j++) {
    const c = s[j];
    if (q) {
      if (c === '\\') j++;
      else if (c === q) q = '';
      continue;
    }
    if (c === "'" || c === '"' || c === '`') q = c;
    else if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c) && depth-- === 0) return s.slice(i, j);
  }
  return s.slice(i);
}

/** The right-hand side of `const NAME = …` (to the end of the statement). */
function rhsAt(s: string, i: number): string {
  let depth = 0;
  let q = '';
  for (let j = i; j < s.length; j++) {
    const c = s[j];
    if (q) {
      if (c === '\\') j++;
      else if (c === q) q = '';
      else if (q === '`' && c === '$' && s[j + 1] === '{') {
        // a template's ${…}: skip to its brace
        let d = 0;
        for (j += 1; j < s.length; j++) {
          if (s[j] === '{') d++;
          else if (s[j] === '}' && --d === 0) break;
        }
      }
      continue;
    }
    if (c === "'" || c === '"' || c === '`') q = c;
    else if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth--;
    else if ((c === ';' || c === '\n') && depth <= 0) return s.slice(i, j);
  }
  return s.slice(i);
}

/** `const NAME = …` in this file, else exported from any file. */
function defOf(name: string, file: string): string | null {
  const re = new RegExp(`(?:export\\s+)?(?:const|let)\\s+${name.replace(/\$/g, '\\$')}\\s*(?::[^=\\n]+)?=\\s*`, 'g');
  const tryIn = (s: string) => {
    const m = re.exec(s);
    re.lastIndex = 0;
    return m ? rhsAt(s, m.index + m[0].length) : null;
  };
  const here = tryIn(SRC.get(file)!);
  if (here) return here;
  for (const [f, s] of SRC) if (f !== file && new RegExp(`export\\s+const\\s+${name}\\b`).test(s)) return tryIn(s);
  return null;
}

/** Key-like strings in an expression: literals and templates (${…} → *), dropping words like 'me' and 'e2b'. */
function stringsIn(x: string): string[] {
  const out: string[] = [];
  for (const m of x.matchAll(/'([^'\n]*)'|"([^"\n]*)"|`([^`]*)`/g)) {
    const v = (m[1] ?? m[2] ?? m[3] ?? '').replace(/\$\{[^}]*\}/g, '*');
    if (v.length >= 4 && /[-:.]/.test(v) && !/\s/.test(v)) out.push(v);
  }
  return out;
}

/** The keys an expression names, or null when it is a parameter (dynamic). */
function keysOf(expr: string, file: string): string[] | null {
  const e = expr.replace(/\s+/g, ' ').trim();
  if (/^['"`]/.test(e)) return stringsIn(e);
  const m = /^([A-Za-z_$][\w$]*)\s*(\.\s*([\w$]+)|\[[^\]]*\]|\([^)]*\))?$/.exec(e);
  if (!m) return stringsIn(e).length ? stringsIn(e) : null;
  const rhs = defOf(m[1], file);
  if (!rhs) return null;
  if (m[3]) {
    const prop = new RegExp(`\\b${m[3]}\\s*:\\s*(['"\`][^'"\`]*['"\`])`).exec(rhs);
    return prop ? stringsIn(prop[1]) : null;
  }
  const xs = stringsIn(rhs);
  return xs.length ? xs : null;
}

type Site = { file: string; line: number; expr: string; keys: string[] | null };
const sites: Site[] = [];
const lineOf = (s: string, i: number) => s.slice(0, i).split('\n').length;
for (const [file, s] of SRC) {
  const add = (i: number, expr: string) => sites.push({ file, line: lineOf(s, i), expr, keys: keysOf(expr, file) });
  for (const m of s.matchAll(/\.setItem(?:Async)?\s*\(/g)) add(m.index!, argAt(s, m.index! + m[0].length));
  for (const m of s.matchAll(/\bappendToList\s*\(/g)) if (!/function\s+$/.test(s.slice(Math.max(0, m.index! - 16), m.index!))) add(m.index!, argAt(s, m.index! + m[0].length));
  for (const m of s.matchAll(/INTO kv \(key, value\) VALUES \(\?, \?\)['"`]\s*,\s*/g)) add(m.index!, argAt(s, m.index! + m[0].length));
  for (const m of s.matchAll(/\.multiSet\s*\(\s*\[/g)) {
    const body = blockAt(s, m.index! + m[0].length);
    for (const p of body.matchAll(/\[\s*([^,\]]+),/g)) add(m.index!, p[1]);
  }
  for (const w of DYNAMIC[file]?.wrappers ?? []) for (const m of s.matchAll(new RegExp(`\\b${w}\\s*\\(`, 'g'))) {
    if (/(const|function)\s+$/.test(s.slice(Math.max(0, m.index! - 10), m.index!))) continue;
    add(m.index!, argAt(s, m.index! + m[0].length));
  }
}
// store.ts's own internal setItem / multiSet / appendToList calls are the Store, not callers.
const real = sites.filter((x) => !(x.file === 'src/lib/store.ts' && x.keys === null));

/* ------------------------------------------------------------------ 1. key writes ------------------------------------------------------------------ */

const PERSONAL = /body|blood|lab|read|dose|med|visit|triage|symptom|mood|pulse|weight|steps?|check|note|journal|ice|ins|zip|goal|need|health|fast|refill|pharm|answer|profile|history/i;
const seen = new Set<string>();
for (const x of real) {
  const where = `${x.file}:${x.line}`;
  if (LIST) console.log(`${where}\t${x.expr}\t→ ${x.keys ? x.keys.join(' | ') : '(dynamic)'}`);
  if (x.keys === null) {
    const dyn = DYNAMIC[x.file];
    ok(!!dyn, `${where}: setItem key \`${x.expr}\` could not be worked out. Use a named key constant, or add the file to DYNAMIC with why.`);
    continue;
  }
  ok(x.keys.length > 0, `${where}: no key found in \`${x.expr}\``);
  for (const k of x.keys) {
    seen.add(k);
    const c = KEYS[k];
    ok(
      !!c,
      `${where}: new kv key '${k}'${PERSONAL.test(k) ? ' looks like personal health data' : ''}. Save personal data as a record the graph reads (AGENTS.md), or classify it in KEYS with a reason (${DOC}).`,
    );
    if (c) ok(c[1].trim().length >= 6, `${k}: has a reason`);
    if (c?.[0] === 'gap') ok(/^G\d+:/.test(c[1]), `${k}: a known gap names its row in ${DOC} (G<n>: …)`);
  }
}
// logInfo really routes the 'log' keys (db.ts), so they are rows the graph reads.
const dbTs = SRC.get('src/lib/log-lists.ts') ?? '';
for (const [k, [kind]] of Object.entries(KEYS)) {
  if (kind !== 'log' && !['hsl-refills'].includes(k)) continue;
  const stem = k.replace(/^hsl-/, '').replace(/-\*.*$/, '');
  ok(dbTs.includes(`'${k}'`) || new RegExp(`hsl-(?:\\(|[a-z|]*\\|)?[a-z|]*${stem}`).test(dbTs) || (stem === 'doses' && dbTs.includes('hsl-doses-')), `${k}: log-lists.ts logInfo routes it into entries`);
}
const stale = Object.keys(KEYS).filter((k) => !seen.has(k));
for (const k of stale) console.log(`note: '${k}' (${KEYS[k][0]}) is in the allowlist but no write was found; remove it if it moved into the graph`);

/* ------------------------------------------------------------------ 2 & 3. tables ------------------------------------------------------------------ */

const points = SRC.get('src/lib/graph/points.ts')!;
const ps = /export const POINT_SOURCES[^=]*=\s*\{/.exec(points)!;
const psBody = blockAt(points, ps.index + ps[0].length);
const graphTables = new Set([...psBody.matchAll(/^ {2}([a-z_]+): \{/gm)].map((m) => m[1]));
ok(graphTables.size >= 20, `POINT_SOURCES parsed (${graphTables.size} tables)`);
const gstore = SRC.get('src/lib/graph/store.ts')!;
for (const m of /SIDE_TABLES = \[([^\]]*)\]/.exec(gstore)?.[1].matchAll(/'([a-z_]+)'/g) ?? []) graphTables.add(m[1]);
for (const m of gstore.matchAll(/FROM ([a-z_]+) WHERE person/g)) graphTables.add(m[1]);
const recordsTs = SRC.get('src/lib/health-graph/records.ts')!;
for (const m of recordsTs.matchAll(/mine\.([a-z_]+)/g)) graphTables.add(m[1]);

const created = new Map<string, string>();
for (const [f, s] of SRC) {
  if (!f.startsWith('src/lib/') || f.includes('/pocket-graph/')) continue;
  for (const m of s.matchAll(/CREATE TABLE IF NOT EXISTS ([a-z0-9_]+)\s*\(/g)) if (!created.has(m[1])) created.set(m[1], f);
}
const schema = SRC.get('src/lib/repo/schema.ts')!;
for (const t of graphTables) {
  ok(created.has(t), `graph table '${t}' is created in src/lib (repo/schema.ts or an additive store)`);
  if (t !== 'symptom_days') ok(new RegExp(`CREATE TABLE IF NOT EXISTS ${t}\\b`).test(schema), `graph table '${t}' is in repo/schema.ts`);
}
for (const [t, f] of created) {
  if (graphTables.has(t)) continue;
  const c = TABLES[t];
  ok(!!c, `table '${t}' (${f}) is not read by the graph: read it in graph/points.ts or classify it in TABLES (${DOC})`);
  if (c?.[0] === 'gap') ok(/^T\d+:/.test(c[1]), `${t}: a table gap names its row in ${DOC} (T<n>: …)`);
}
for (const t of Object.keys(TABLES)) ok(created.has(t), `TABLES '${t}' still exists`);

/* ------------------------------------------------------------------ the doc ------------------------------------------------------------------ */

let doc = '';
try {
  doc = fs.readFileSync(DOC, 'utf8');
} catch {}
const gapIds = new Set([...Object.values(KEYS), ...Object.values(TABLES)].filter(([k]) => k === 'gap').map(([, w]) => /^([GT]\d+):/.exec(w)?.[1] ?? ''));
for (const id of gapIds) ok(new RegExp(`\\|\\s*${id}\\s*\\|`).test(doc), `${DOC} has a row for ${id}`);

const gaps = Object.entries(KEYS).filter(([k, [c]]) => c === 'gap' && seen.has(k)).length + Object.entries(TABLES).filter(([t, [c]]) => c === 'gap' && created.has(t)).length;
console.log(`${fail ? '✗' : '✓'} graph coverage: ${pass} passed, ${fail} failed (${gaps} known gaps)`);
if (fail) process.exit(1);

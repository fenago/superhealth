/* eslint-disable @typescript-eslint/no-require-imports */
import AsyncStorage from '@/lib/store';
import { Platform } from 'react-native';

import { cloudAllows, type CloudKind } from '@/lib/consent';
import Engine from '@/lib/engine';
import { NON_EXPANSION, fplPercent } from '@/lib/fpl';
import { healthAvailable, healthTrends, readHealth } from '@/lib/health';
import { healthName, isAndroidOS } from '@/lib/platform-words';
import { loadHousehold } from '@/lib/household';
import { HEALTH_LINKED_KEY, loadFacts } from '@/lib/memory';
import { inExpoGo } from '@/lib/native';
import { activeId } from '@/lib/people';
import { loadForm } from '@/lib/profile';
import { loadReadings } from '@/lib/readings';
import { describe, loadReminders } from '@/lib/reminders';
import { officialForAI, tuneAll } from '@/lib/official-weather';
import { riskGroups } from '@/lib/triggers';
import { conditions } from '@/lib/weather';
import { fetchOfficialAlerts } from '@/lib/weather-triggers';
import { shortageFor } from '@/lib/drug-data';
import { fairPriceForAI, priceLookupForAI } from '@/lib/price-lookup';
import { isSensitiveName } from '@/lib/sensitive';
import { hideSensitiveFor } from '@/lib/sensitive-cloud';

/**
 * Small functions the AI can call on its own to "check the room" before it answers:
 * where you are, the weather, your steps and motion, Apple Health, your readings, medicines,
 * reminders and coverage. For Gemma 4 on the phone the app runs the ones a question clearly calls for first (ai-prefetch.ts)
 * and describes a few more it may ask for (ai-tools.ts); Gemini (with a key)
 * calls them through Google's function calling. Each one only reads.
 */
export type SensorTool = {
  name: string;
  description: string;
  parameters: { type: 'object'; properties: Record<string, { type: string; description?: string; enum?: string[] }>; required?: string[] };
  /** Shown under the answer, e.g. "📍 Location". */
  label: string;
  /**
   * The kind of personal data this tool reads. When answers come from Google (the person's own key),
   * the tool is only offered and run if the person allowed this kind in AI settings.
   */
  consent?: CloudKind;
  run: (args: Record<string, unknown>, ctx?: ToolCtx) => Promise<unknown>;
};
/** cloud: the result goes to Google, so personal data needs the person's consent. */
export type ToolCtx = { cloud: boolean };

/** Said instead of a web lookup for a private topic or code (HIV, STDs, pregnancy, drug use): nothing goes online. */
const PRIVATE_NO_LOOKUP = {
  result:
    'Private topic: Super Health does not look it up online, so nothing about it leaves the phone. Explain it in general, plain words from what you know, without guessing about this person, and suggest a clinic or a free, confidential testing site for questions.',
};
/** A private test from the built-in lab guide (data/lab-catalog.ts): no network. */
function privateTestAnswer(test: { name: string; whatIs?: string; ifHigh?: string; ifLow?: string } | null) {
  if (!test?.whatIs) return PRIVATE_NO_LOOKUP;
  return {
    source: 'Super Health built-in lab guide (no web lookup for private tests)',
    test: test.name,
    what_it_is: test.whatIs,
    ...(test.ifHigh ? { if_high_or_positive: test.ifHigh } : {}),
    ...(test.ifLow ? { if_low_or_negative: test.ifLow } : {}),
    note: 'Private test: answer from this only, in plain words, and suggest the lab results screen or a clinic.',
  };
}
const mayLocate = (ctx?: ToolCtx) => !ctx?.cloud || cloudAllows('location');

const noArgs = { type: 'object' as const, properties: {} };
const qtyOf = (v: unknown) => {
  const n = Math.round(Number(v));
  return n > 0 && n <= 1000 ? n : 30;
};

let lastFix: { at: number; lat: number; lon: number; city?: string; region?: string } | null = null;
/** Has the person already allowed location? Never asks. */
export async function locationAllowed(): Promise<boolean> {
  try {
    return (await require('expo-location').getForegroundPermissionsAsync()).granted === true;
  } catch {
    return false;
  }
}

async function locate() {
  if (lastFix && Date.now() - lastFix.at < 10 * 60_000) return lastFix;
  const Location = require('expo-location');
  const p = await Location.requestForegroundPermissionsAsync();
  if (!p.granted) throw new Error('Location permission is off.');
  const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
  const [a] = await Location.reverseGeocodeAsync(pos.coords).catch(() => []);
  lastFix = { at: Date.now(), lat: Math.round(pos.coords.latitude * 100) / 100, lon: Math.round(pos.coords.longitude * 100) / 100, city: a?.city ?? a?.subregion, region: a?.region };
  return lastFix;
}

function pedometer(): any | null {
  if (Platform.OS !== 'ios' || inExpoGo) return null;
  try {
    return require('expo-sensors').Pedometer;
  } catch {
    return null;
  }
}

const linked = async () => healthAvailable() && (await AsyncStorage.getItem(HEALTH_LINKED_KEY)) === '1';

export const SENSOR_TOOLS: SensorTool[] = [
  {
    name: 'get_date_time',
    label: '🕒 Date and time',
    description: 'Current local date, time and day of the week.',
    parameters: noArgs,
    run: async () => {
      const d = new Date();
      return { date: d.toDateString(), time: d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }), hour: d.getHours() };
    },
  },
  {
    name: 'get_location',
    consent: 'location',
    label: '📍 Location',
    description: "The person's approximate location (city, state and rough coordinates). Use for anything about places, local prices, clinics or weather.",
    parameters: noArgs,
    run: async () => {
      const f = await locate();
      return { city: f.city, state: f.region, lat: f.lat, lon: f.lon };
    },
  },
  {
    name: 'get_weather',
    consent: 'location',
    label: '☀️ Weather and air',
    description:
      'Current temperature, feels-like and today’s max heat index, humidity, air quality (AQI), and official National Weather Service alerts (heat, cold, storm, air) where the person is, tuned to their conditions with plan tips. Use before advice about going outside, exercise, heat, cold, asthma or storms. Cite official alerts with their source and time.',
    parameters: noArgs,
    run: async (_a, ctx) => {
      const f = await locate();
      const person = activeId();
      // Tuning to conditions reads health data: for a cloud AI, only with the person's health consent.
      const mayTune = !ctx?.cloud || cloudAllows('health');
      const [c, off, form, facts] = await Promise.all([
        conditions(f.lat, f.lon),
        fetchOfficialAlerts(f.lat, f.lon).catch(() => null),
        mayTune ? loadForm(person).catch(() => null) : null,
        mayTune ? loadFacts(person).catch(() => []) : [],
      ]);
      const age = parseInt(form?.age ?? '', 10);
      const groups = riskGroups(form?.on ?? [], facts.filter((x) => !x.unconfirmed).map((x) => x.text), Number.isFinite(age) ? age : null);
      return {
        place: f.city,
        ...c,
        aqiSource: 'Open-Meteo forecast',
        ...(off ? officialForAI(tuneAll(off.alerts, groups), off.at) : { officialAlerts: { error: 'The National Weather Service could not be reached.' } }),
      };
    },
  },
  {
    name: 'find_care_nearby',
    label: '🏥 Care nearby',
    description: 'A maps-app search link for kinds of places find_care does not list: free clinics, urgent care, pharmacies, dentists or another kind of place. For health centers, hospitals and mental health care, use find_care (real places).',
    parameters: { type: 'object', properties: { kind: { type: 'string', description: 'What to look for, e.g. "free clinic", "community health center", "urgent care", "pharmacy", "dentist sliding scale"' } }, required: ['kind'] },
    run: async (a, ctx) => {
      const f = mayLocate(ctx) ? await locate().catch(() => null) : null;
      const q = String(a.kind ?? 'community health center');
      const near = f ? `&sll=${f.lat},${f.lon}` : '';
      return {
        near: f?.city ?? 'your area',
        mapLink: `https://maps.apple.com/?q=${encodeURIComponent(q)}${near}`,
        federalFinder: 'https://findahealthcenter.hrsa.gov',
        tip: 'Community health centers charge by income, even with no insurance.',
      };
    },
  },
  {
    name: 'find_care',
    label: '🏥 Real places near you',
    description:
      'Real places near the person, with source and date: need="doctor" → community health centers (HRSA; fees by income, even with no insurance); "hospital" → hospitals with Medicare star ratings; "mental_health" or "addiction" → treatment from FindTreatment.gov (always say 988 first). Use for "I have no insurance and need a doctor", "where can I go", "is this hospital good", counseling or rehab. Uses a ZIP if given, else the rounded location. Paste the returned "visual" block in your answer.',
    parameters: {
      type: 'object',
      properties: {
        need: { type: 'string', enum: ['doctor', 'hospital', 'mental_health', 'addiction'], description: 'What kind of care' },
        zip: { type: 'string', description: 'A 5-digit US ZIP code, if the person gave one' },
        sliding_only: { type: 'boolean', description: 'mental_health/addiction only: only places with fees based on income' },
      },
      required: ['need'],
    },
    run: async (a, ctx) => {
      const { prepareCareData } = require('@/lib/care-refresh');
      const { findCare } = require('@/lib/find-care');
      await prepareCareData();
      const f = !a.zip && mayLocate(ctx) ? await locate().catch(() => null) : null;
      // No ZIP said and no location: use the ZIP from the start questions, if they gave one.
      const zip = a.zip || (f ? '' : require('@/lib/onboarding').savedZip());
      return findCare({ ...a, zip: zip || undefined }, f ? { lat: f.lat, lon: f.lon } : null);
    },
  },
  {
    name: 'get_steps',
    consent: 'health',
    label: '👟 Steps',
    description: `Steps today and for each of the last 7 days, from the phone’s motion chip and ${healthName()}.`,
    parameters: noArgs,
    run: async () => {
      if (await linked()) {
        const t = await healthTrends();
        if (t.stepsByDay.some((d) => d.steps > 0)) return { source: healthName(), days: t.stepsByDay, today: t.stepsByDay.at(-1)?.steps };
      }
      const P = pedometer();
      if (!P || !(await P.isAvailableAsync())) return { error: 'Step counting is not available on this phone.' };
      // Android's step chip keeps no history: an error, not a week of zeros.
      if (Platform.OS === 'android') return { error: `This phone keeps no step history. They can connect ${healthName()} in Super Health to see steps.` };
      const days: { day: string; steps: number }[] = [];
      const midnight = new Date();
      midnight.setHours(0, 0, 0, 0);
      for (let i = 6; i >= 0; i--) {
        const start = new Date(midnight.getTime() - i * 86_400_000);
        const end = i === 0 ? new Date() : new Date(start.getTime() + 86_400_000);
        const r = await P.getStepCountAsync(start, end).catch(() => ({ steps: 0 }));
        days.push({ day: start.toLocaleDateString('en-US', { weekday: 'short' }), steps: r.steps });
      }
      return { source: 'iPhone motion chip', days, today: days.at(-1)?.steps };
    },
  },
  {
    name: 'get_motion',
    consent: 'health',
    label: '📱 Motion',
    description: 'A 2-second reading of the phone’s motion sensor: whether the person seems still, walking or moving a lot right now.',
    parameters: noArgs,
    run: async () => {
      if (Platform.OS === 'web') return { error: 'No motion sensor here.' };
      const { Accelerometer } = require('expo-sensors');
      if (!(await Accelerometer.isAvailableAsync())) return { error: 'No motion sensor.' };
      const mags: number[] = [];
      Accelerometer.setUpdateInterval(50);
      const sub = Accelerometer.addListener((d: { x: number; y: number; z: number }) => mags.push(Math.sqrt(d.x * d.x + d.y * d.y + d.z * d.z)));
      await new Promise((r) => setTimeout(r, 2000));
      sub.remove();
      if (mags.length < 5) return { error: 'The motion sensor gave no reading.' };
      const mean = mags.reduce((a, b) => a + b, 0) / (mags.length || 1);
      const sd = Math.sqrt(mags.reduce((a, b) => a + (b - mean) ** 2, 0) / (mags.length || 1));
      return { state: sd < 0.03 ? 'still (phone resting)' : sd < 0.25 ? 'light movement' : 'walking or moving a lot', variability: Math.round(sd * 100) / 100 };
    },
  },
  {
    name: 'get_health_data',
    consent: 'health',
    label: `❤️ ${healthName()}`,
    description: isAndroidOS
      ? 'Latest readings from Health Connect and a connected watch: steps today, heart rate, resting heart rate, sleep last night, blood pressure, weight, blood sugar, oxygen.'
      : 'Latest readings from Apple Health and Apple Watch: steps today, heart rate, resting heart rate, sleep last night, blood pressure, weight, blood sugar.',
    parameters: noArgs,
    run: async () => {
      if (!(await linked())) return { error: `${healthName()} is not connected. They can connect it in Super Health.` };
      const h = await readHealth();
      return {
        stepsToday: h.stepsToday,
        heartRate: h.heartRate?.value,
        restingHeartRate: h.restingHeartRate?.value,
        sleepHoursLastNight: h.sleepHours,
        bloodPressure: h.bloodPressure ? `${h.bloodPressure.sys}/${h.bloodPressure.dia} (${h.bloodPressure.date.toDateString()})` : undefined,
        weightLb: h.weight?.value,
        bloodSugar: h.glucose ? `${Math.round(h.glucose.value)} mg/dL` : undefined,
      };
    },
  },
  {
    name: 'get_health_trends',
    consent: 'health',
    label: '📈 Trends',
    description: `This week vs last week averages from ${healthName()}: resting heart rate, blood pressure, weight, blood sugar, plus daily steps. Use to spot changes and celebrate wins.`,
    parameters: noArgs,
    run: async () => ((await linked()) ? healthTrends() : { error: `${healthName()} is not connected.` }),
  },
  {
    name: 'get_saved_readings',
    consent: 'health',
    label: '🩺 Saved readings',
    description: 'Blood pressure and blood sugar readings the person saved in Super Health (most recent first).',
    parameters: noArgs,
    run: async () =>
      (await loadReadings())
        .slice(0, 12)
        .map((r) => (r.kind === 'bp' ? { when: new Date(r.t).toDateString(), bp: `${r.sys}/${r.dia}`, pulse: r.pulse } : { when: new Date(r.t).toDateString(), sugar: r.mgdl, fasting: r.fasting })),
  },
  {
    name: 'get_medicines',
    consent: 'list',
    label: '💊 Medicines',
    description: 'The person’s medicines and supplements with what each is for and lower-cost options.',
    parameters: noArgs,
    run: async () => {
      const f = await loadForm();
      const facts = await loadFacts(activeId());
      const mm = Engine.matchMeds(f?.meds ?? '');
      return {
        medicines: mm.found.map((x) => {
          const m = Engine.MEDS[x.k];
          return { name: x.typed, is: m?.label, for: m?.does, cheaper: m?.cash };
        }),
        unknown: mm.unknown,
        // FDA shortage list, matched on the phone (drug-data.ts): plan refills early when one is listed.
        shortages: mm.found.flatMap((x) => shortageFor(x.typed).map((sh) => `${x.typed}: FDA lists ${sh.name} as ${sh.availability || 'in shortage'} (updated ${sh.updated})`)),
        notes: facts.filter((x) => x.kind === 'med').map((x) => x.text),
        allergies: f?.allergy || undefined,
      };
    },
  },
  {
    name: 'get_reminders',
    consent: 'list',
    label: '⏰ Reminders',
    description: 'Medicine and checkup reminders the person has set.',
    parameters: noArgs,
    run: async () => (await loadReminders()).map((r) => describe(r)),
  },
  {
    name: 'search_health_history',
    consent: 'notes',
    label: '🕸️ Health history',
    description: 'Search everything the person has shared over time (doctor visits, scanned bills and labs, translated conversations, saved facts) and how those things connect. Use when the question touches their past care, a doctor, a medicine change, a bill or a result.',
    parameters: { type: 'object', properties: { query: { type: 'string', description: 'What to look for, e.g. "blood pressure medicine changes" or "St. Mary bill"' } }, required: ['query'] },
    run: async (a) => {
      // askContext keeps the privacy gates (cloud audience, notes consent, no other person's rows).
      const { askContext, graphOn } = require('@/lib/graph') as typeof import('@/lib/graph');
      if (!graphOn()) return { result: 'Their health history search is turned off.' };
      const r = await askContext(String(a.query ?? ''));
      return r.covered ? r.prompt : { result: 'Nothing found about that in what was searched. They can look with Search in the app or in their documents.' };
    },
  },
  {
    name: 'check_result_range',
    consent: 'health',
    label: '🧪 Your result',
    description:
      'The person’s newest saved result for one lab test and whether it is ABOVE, BELOW or INSIDE the range printed on their report, worked out in code. Use it for any "is my ___ normal / high / low / in range?" question instead of comparing numbers yourself. Give the test name as they said it, e.g. "A1c", "LDL", "vitamin D".',
    parameters: { type: 'object', properties: { test: { type: 'string', description: 'Test name, e.g. "A1c" or "eGFR"' } }, required: ['test'] },
    run: async (a, ctx) => {
      const { labResults } = require('@/lib/repo') as typeof import('@/lib/repo');
      const { matchLabTest } = require('@/lib/lab-name') as typeof import('@/lib/lab-name');
      const { checkResultRange } = require('@/lib/record-tools') as typeof import('@/lib/record-tools');
      const test = String(a.test ?? '').trim();
      if (!test) return { result: 'Say which test to check.' };
      const t = matchLabTest(test);
      return checkResultRange(test, await labResults.list(activeId()), { aliases: t ? [t.name, ...t.aliases] : [], hide: hideSensitiveFor(!!ctx?.cloud) });
    },
  },
  {
    name: 'find_in_records',
    consent: 'health',
    label: '📋 Your records',
    description:
      'Checks whether an allergy, condition, medicine or lab test is in the person’s saved records: yes with the details (taking now or stopped, past or current, a relative’s condition), or a plain "not in your records". Use it for "Do I have ___?", "Am I allergic to ___?", "Am I taking / did I stop ___?" before answering.',
    parameters: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['allergy', 'condition', 'medicine', 'lab'], description: 'What to look for' },
        name: { type: 'string', description: 'The name as they said it, e.g. "penicillin", "gout", "metformin"' },
      },
      required: ['kind', 'name'],
    },
    run: async (a, ctx) => {
      const repo = require('@/lib/repo') as typeof import('@/lib/repo');
      const { matchLabTest } = require('@/lib/lab-name') as typeof import('@/lib/lab-name');
      const { findInRecords } = require('@/lib/record-tools') as typeof import('@/lib/record-tools');
      const kind = String(a.kind ?? '') as 'allergy' | 'condition' | 'medicine' | 'lab';
      const name = String(a.name ?? '').trim();
      if (!['allergy', 'condition', 'medicine', 'lab'].includes(kind) || !name) return { result: 'Give a kind (allergy, condition, medicine or lab) and a name.' };
      const id = activeId();
      const t = kind === 'lab' ? matchLabTest(name) : null;
      const [labs, conditions, allergies, medicines] = await Promise.all([
        kind === 'lab' ? repo.labResults.list(id) : [],
        kind === 'condition' ? repo.conditions.list(id) : [],
        kind === 'allergy' ? repo.allergies.list(id) : [],
        kind === 'medicine' ? repo.medications.list(id) : [],
      ]);
      return findInRecords(kind, name, { labs, conditions, allergies, medicines }, { aliases: t ? [t.name, ...t.aliases] : [], hide: hideSensitiveFor(!!ctx?.cloud) });
    },
  },
  {
    name: 'check_coverage',
    consent: 'list',
    label: '🪪 Coverage',
    description: 'Estimate which low-cost coverage the person may qualify for from their saved household size, income and state (Medicaid, Marketplace savings, hospital financial aid). Use for any question about insurance, bills or affording care.',
    parameters: noArgs,
    run: async () => {
      const h = await loadHousehold();
      if (!h.income) return { error: 'Household income not saved yet. Ask them, or suggest the get-to-know-you questions.' };
      const pct = fplPercent(Number(h.income), h.size, h.state);
      const expansion = !NON_EXPANSION.includes(h.state);
      return {
        state: h.state,
        householdSize: h.size,
        income: Number(h.income),
        percentOfPovertyLine: pct,
        medicaidLikely: expansion ? pct <= 138 : h.kids || h.pregnant ? 'possibly for children or pregnancy' : 'unlikely for most adults in this state',
        marketplaceSavingsLikely: pct >= 100,
        hospitalFinancialAidLikely: pct <= 400,
        kidsFreeOrCheapCoverage: h.kids ? 'Children often qualify for Medicaid or CHIP at higher incomes' : undefined,
      };
    },
  },
  {
    name: 'check_drug_recalls',
    label: '🏛️ FDA recalls',
    description: 'Check the FDA’s official list of drug recalls for one medicine. Use when the person asks if a medicine is recalled or safe, or after they add a new medicine.',
    parameters: { type: 'object', properties: { medicine: { type: 'string', description: 'Medicine name, brand or generic, e.g. "metformin"' } }, required: ['medicine'] },
    run: async (a) => {
      const { drugRecalls } = require('@/lib/health-apis');
      const r = await drugRecalls(String(a.medicine ?? ''));
      return r.length ? { recalls: r, note: 'Recalls usually affect specific lots or makers. Compare the maker and lot number on the bottle, and ask the pharmacist before stopping a medicine.' } : { recalls: [], result: 'No FDA recalls found for that name.' };
    },
  },
  {
    name: 'price_lookup',
    label: '💲 Medicine prices',
    description:
      'Real prices for one medicine, read on the phone from bundled lists (nothing is sent): the Cost Plus Drugs price (mailed, with fee and shipping), store low-price generic lists, a fair cash price from what pharmacies pay (NADAC), any FDA shortage, and links to compare more (GoodRx, SingleCare, Amazon Pharmacy, Costco), plus the maker\'s own self-pay price for big brands (Ozempic, Wegovy, Zepbound). Use for any question about what a medicine costs, with the exact name the person said. Answer for that medicine first. Cite the source and date it gives. When it returns a visual, show it.',
    parameters: {
      type: 'object',
      properties: {
        medicine: { type: 'string', description: 'Medicine name, e.g. "metformin"' },
        strength: { type: 'string', description: 'e.g. "500 mg", if known' },
        quantity: { type: 'number', description: 'Number of pills, default 30' },
      },
      required: ['medicine'],
    },
    run: async (a) => priceLookupForAI(String(a.medicine ?? ''), a.strength ? String(a.strength) : undefined, qtyOf(a.quantity)),
  },
  {
    name: 'fair_price',
    label: '⚖️ Fair price check',
    description:
      'Is a medicine price fair? Compares a price the person was charged or quoted (from a receipt, a bill or the pharmacy) with what US pharmacies pay for it (CMS NADAC, bundled on the phone) and a fair cash range. Use after a receipt snap or when someone asks "is $X a lot for ...". Cite the source and date it gives, and show its visual.',
    parameters: {
      type: 'object',
      properties: {
        medicine: { type: 'string', description: 'Medicine name' },
        strength: { type: 'string', description: 'e.g. "20 mg"' },
        quantity: { type: 'number', description: 'Number of pills, default 30' },
        charged: { type: 'number', description: 'What they paid or were quoted, in dollars' },
      },
      required: ['medicine'],
    },
    run: async (a) => {
      const charged = Number(String(a.charged ?? '').replace(/[$,\s]/g, ''));
      return fairPriceForAI(String(a.medicine ?? ''), a.strength ? String(a.strength) : undefined, qtyOf(a.quantity), Number.isFinite(charged) && charged > 0 ? charged : undefined);
    },
  },
  {
    name: 'cheaper_in_family',
    label: '👪 Same-family medicines',
    description:
      'Other medicines in the same family (RxClass, US National Library of Medicine) with their lowest Cost Plus prices, cheapest first. Only the medicine name is sent. Use only AFTER price_lookup for the medicine the person named, and lead with that medicine\'s own price; never lead with a different medicine (asked for Ozempic: Ozempic first, then Wegovy or others). Always present these as "ask your doctor whether one of these could work for you", never as "switch".',
    parameters: { type: 'object', properties: { medicine: { type: 'string', description: 'The medicine they take' } }, required: ['medicine'] },
    run: async (a) => {
      const { familyPrices } = require('@/lib/rxclass');
      const r = await familyPrices(String(a.medicine ?? ''));
      if (!r) return { result: 'No medicine family found for that name.' };
      return {
        family: r.family.className,
        options: r.options.slice(0, 6).map((o: { name: string; strength: string; total: number; current: boolean; cheaper: boolean }) => ({ name: o.name, lowestCostPlus: `$${o.total.toFixed(2)} for 30 (${o.strength})`, theirs: o.current || undefined, costsLess: o.cheaper || undefined })),
        source: `RxClass (NLM) family; Cost Plus Drugs price list, checked ${r.checked}`,
        say: 'Medicines in one family are not always interchangeable. Frame these only as questions to ask their doctor. Never tell them to switch or stop.',
      };
    },
  },
  {
    name: 'lookup_medicine',
    label: '💊 Medicine facts',
    description: 'Look up a medicine’s official name, ingredients and brand names (RxNorm, National Library of Medicine). Use when a medicine name is unclear, misspelled or a brand.',
    parameters: { type: 'object', properties: { medicine: { type: 'string', description: 'What the person called it' } }, required: ['medicine'] },
    run: async (a) => {
      const { rxNormalize } = require('@/lib/health-apis');
      return (await rxNormalize(String(a.medicine ?? ''))) ?? { result: 'No match found. Ask the person to spell it or read it from the label.' };
    },
  },
  {
    name: 'health_topic',
    label: '📚 MedlinePlus',
    description: 'Trusted plain-language information about a condition, test, symptom or treatment from MedlinePlus (US National Library of Medicine), in English or Spanish. Use to ground explanations in an official source and share the link.',
    parameters: { type: 'object', properties: { topic: { type: 'string', description: 'e.g. "high blood pressure", "A1c test"' }, spanish: { type: 'boolean', description: 'true for Spanish' } }, required: ['topic'] },
    run: async (a) => {
      // A private topic (HIV, STDs, pregnancy, drug use…) is never put in a web address, on any engine.
      if (isSensitiveName(String(a.topic ?? ''))) return PRIVATE_NO_LOOKUP;
      const { medlinePlus } = require('@/lib/health-apis');
      const r = await medlinePlus(String(a.topic ?? ''), a.spanish === true || a.spanish === 'true');
      return r.length ? { source: 'MedlinePlus (U.S. National Library of Medicine)', checked: new Date().toISOString().slice(0, 10), pages: r } : { result: 'No MedlinePlus page found.' };
    },
  },
  {
    name: 'explain_lab_test',
    label: '📚 MedlinePlus',
    description:
      'Plain-language explanation of a lab test from MedlinePlus (U.S. National Library of Medicine), in English or Spanish: what it measures and why it is done. Give the test name as printed on the report (e.g. "Hemoglobin A1c", "eGFR") or its LOINC code. Only the test code is looked up, never the person or the result. Cite the source and date it returns.',
    parameters: {
      type: 'object',
      properties: { test: { type: 'string', description: 'Test name or LOINC code, e.g. "A1c" or "4548-4"' }, spanish: { type: 'boolean', description: 'true for Spanish' } },
      required: ['test'],
    },
    run: async (a) => {
      const lw = require('@/lib/lab-words') as typeof import('@/lib/lab-words');
      const { matchLabTest } = require('@/lib/lab-name') as typeof import('@/lib/lab-name');
      const typed = String(a.test ?? '').trim();
      const test = lw.cleanCode({ system: 'loinc', code: typed }) ? null : matchLabTest(typed);
      const code = lw.cleanCode({ system: 'loinc', code: typed }) ?? lw.loincFor(test?.id);
      if (!code) return { result: 'No standard code for that test. Use health_topic with the test name instead.' };
      // Private tests (HIV, STI, pregnancy, drug screens): never a MedlinePlus lookup of a private code, on any engine
      // and whatever the sensitive-results setting (a private code never goes in a web address). The answer comes
      // from the app's built-in lab guide (data/lab-catalog.ts), which needs no network.
      if (test?.sensitive || lw.isSensitiveCode(code) || isSensitiveName(typed) || isSensitiveName(test?.name)) return privateTestAnswer(test);
      const r = await lw.explainCode(code, a.spanish === true || a.spanish === 'true' ? 'es' : 'en');
      if (!r?.pages.length) return { result: 'MedlinePlus has no page for this test.' };
      return { source: r.source, checked: r.checked, loinc: code.code, test: test?.name ?? typed, pages: r.pages.map((p) => ({ title: p.title, url: p.url, summary: p.summary.slice(0, 900) })) };
    },
  },
  {
    name: 'explain_condition',
    label: '📚 MedlinePlus',
    description:
      'Plain-language explanation of a health condition from MedlinePlus (U.S. National Library of Medicine), in English or Spanish, by its ICD-10-CM code (e.g. "E11.9" for type 2 diabetes, "I10" for high blood pressure). Only the code is looked up. Cite the source and date it returns.',
    parameters: {
      type: 'object',
      properties: { icd10: { type: 'string', description: 'ICD-10-CM code, e.g. "E11.9"' }, spanish: { type: 'boolean', description: 'true for Spanish' } },
      required: ['icd10'],
    },
    run: async (a) => {
      const lw = require('@/lib/lab-words') as typeof import('@/lib/lab-words');
      const code = lw.cleanCode({ system: 'icd10', code: String(a.icd10 ?? '') });
      if (!code) return { error: 'Not an ICD-10-CM code. Use health_topic with the condition name instead.' };
      // A private condition's code is never put in a web address, on any engine.
      if (lw.isSensitiveCode(code)) return PRIVATE_NO_LOOKUP;
      const r = await lw.explainCode(code, a.spanish === true || a.spanish === 'true' ? 'es' : 'en');
      if (!r?.pages.length) return { result: 'MedlinePlus has no page for this code.' };
      return { source: r.source, checked: r.checked, icd10: code.code, pages: r.pages.map((p) => ({ title: p.title, url: p.url, summary: p.summary.slice(0, 900) })) };
    },
  },
  {
    name: 'recommended_screenings',
    consent: 'list',
    label: '🩺 Screenings for you',
    description:
      'Screenings, checkups and shots recommended for the person’s age and sex (MyHealthfinder, U.S. Department of Health and Human Services), and a home test from the drugstore where one exists (e.g. a FIT colon test). Use for "what tests should I get?", prevention, or planning ahead. Cite the source and date it returns, and suggest the prevention feature.',
    parameters: { type: 'object', properties: { spanish: { type: 'boolean', description: 'true for Spanish' } } },
    run: async (a, ctx) => {
      const lw = require('@/lib/lab-words') as typeof import('@/lib/lab-words');
      const f = await loadForm();
      const age = parseInt(f?.age ?? '', 10);
      const sex = f?.sex === 'F' || f?.sex === 'M' ? f.sex : null;
      if (!(age > 0) || !sex) return { result: 'Age and sex are not in the profile yet. Ask for them, or suggest filling in the profile.' };
      const r = await lw.preventionFor(age, sex, a.spanish === true || a.spanish === 'true' ? 'es' : 'en');
      if (!r) return { result: 'No list available right now.' };
      // Private topics (HIV, STIs, pregnancy, drug use) are left out for a cloud AI, unless allowed (sensitive-cloud.ts).
      const items = lw.forAI(r.items, hideSensitiveFor(!!ctx?.cloud));
      // What their own records already show, worked out in code, so a shot given last month is not called due.
      const { vaccines, procedures } = require('@/lib/repo') as typeof import('@/lib/repo');
      const { markDone, shotsHeadline } = require('@/lib/record-tools') as typeof import('@/lib/record-tools');
      const id = activeId();
      const [vx, pr] = await Promise.all([vaccines.list(id).catch(() => []), procedures.list(id).catch(() => [])]);
      const marked = markDone(items, [...vx, ...pr] as never, new Date().toLocaleDateString('en-CA'));
      return {
        source: r.source,
        checked: r.checked,
        forAge: age,
        // Two lists, so the model cannot call a done shot "due" (it did, even when told it was done).
        mayBeDue: marked.filter((x) => !x.inRecords?.startsWith('DONE')).map((x) => ({ title: x.title, type: x.kind, url: x.url, homeTest: x.homeTest, labTest: x.labTest, ...(x.inRecords ? { inRecords: x.inRecords } : {}) })),
        alreadyDone: marked.filter((x) => x.inRecords?.startsWith('DONE')).map((x) => ({ title: x.title, inRecords: x.inRecords })),
        startWith: shotsHeadline(marked),
        rule: 'Start your answer with startWith, in the language of the question. Only mayBeDue items can be due. alreadyDone items are done: never call them due.',
        note: 'General list for this age and sex, not a diagnosis. Most insurance covers these at no cost; community health centers charge by income.',
      };
    },
  },
  {
    name: 'lab_tests_for_me',
    consent: 'list',
    label: '🧪 Lab tests for you',
    description:
      'Which lab tests this person is due for, from fixed published rules on their own record (age, conditions, medicines, last results), each with the reason and the lowest cash price, plus the three big panels anyone can order without a doctor: the full checkup (65+ markers), the genetic panel and the detailed heart test. Use for "what blood test should I get?", "which lab tests do I need?" and whenever new lab numbers would help. Never call a panel medically necessary.',
    parameters: { type: 'object', properties: { spanish: { type: 'boolean', description: 'true for Spanish' }, creole: { type: 'boolean', description: 'true for Haitian Creole' } } },
    run: async (a, ctx) => {
      const { pickLabs } = require('@/lib/lab-picks') as typeof import('@/lib/lab-picks');
      const { labFacts } = require('@/lib/lab-facts') as typeof import('@/lib/lab-facts');
      const names = { full: 'Full checkup, 65+ markers', genes: 'Genetic panel, 163 genes, done once', heart: 'Detailed heart blood test' };
      const on = (v: unknown) => v === true || v === 'true';
      const hide = hideSensitiveFor(!!ctx?.cloud);
      const p = pickLabs(await labFacts(activeId(), hide), new Date().toLocaleDateString('en-CA'), on(a.creole) ? 'ht' : on(a.spanish) ? 'es' : 'en');
      return {
        dueForYou: p.due.map((d) => ({ test: d.name, seller: d.seller, price: d.price, because: d.because, why: d.why, lastDone: d.lastDone, url: d.url })),
        bigPanels: p.big.filter((b) => !(hide && b.id === 'genes')).map((b) => ({ test: names[b.id], price: b.price, goodFit: b.good, because: b.because, counselorFirst: b.ask || undefined, url: b.url })),
        note: p.knows ? 'From published guidance and their record, not a diagnosis. Offer the due tests first; they cost less than a big panel. The Labs screen has a button for each.' : 'Age is not saved yet, so nothing can be marked as due. Ask for their age and sex.',
      };
    },
  },
  {
    name: 'family_screenings',
    consent: 'list',
    label: '👪 Family history',
    description:
      'Screenings to ask a doctor about EARLIER because of the person’s family history (relatives, their conditions and ages at diagnosis), from published guidance (colon, breast, prostate, diabetes, heart, aortic aneurysm; genetic counseling for BRCA and Lynch). Use for "my dad had colon cancer, when should I get checked?". Each item is phrased as something to ask; never say the person has a disease or a gene change.',
    parameters: { type: 'object', properties: { spanish: { type: 'boolean', description: 'true for Spanish' }, creole: { type: 'boolean', description: 'true for Haitian Creole' } } },
    run: async (a, ctx) => {
      const fs = require('@/lib/family-screening') as typeof import('@/lib/family-screening');
      const { conditions: conds } = require('@/lib/repo') as typeof import('@/lib/repo');
      const f = await loadForm();
      const age = parseInt(f?.age ?? '', 10);
      const sex = f?.sex === 'F' ? 'female' : f?.sex === 'M' ? 'male' : null;
      const hide = hideSensitiveFor(!!ctx?.cloud);
      const rows = (await conds.list(activeId())).filter((r) => r.category === 'family_history' && !(hide && r.sensitive === 1));
      if (!rows.length) return { result: 'No family history saved yet. Ask who in the family had what, and at what age; it can be added in the profile.' };
      const steps = fs.familySteps(
        rows.map((r) => ({ label: r.label, code: r.code, relative: r.relative, onsetAge: r.onset_age })),
        { age: age > 0 ? age : null, sex, bmi: null },
      );
      const lang = a.creole === true || a.creole === 'true' ? 'ht' : a.spanish === true || a.spanish === 'true' ? 'es' : 'en';
      // Genetic counseling items are sensitive: a cloud AI sees them only when the person allowed it (sensitive-cloud.ts).
      const items = fs.familyForAI(steps, lang, !hide);
      return items.length
        ? { steps: items, note: 'From the family history the person saved, with published guidance. Things to ask a doctor about, not a diagnosis. Never put genetic counseling items in reminders or notifications.' }
        : { result: 'Nothing in the saved family history changes when to start screenings.' };
    },
  },
  {
    name: 'find_doctor',
    label: '🩺 NPI Registry',
    description: 'Find licensed doctors and other clinicians near the person by specialty (e.g. "cardiology", "family medicine", "dermatology"), or check that a named doctor is licensed, from the national NPI Registry.',
    parameters: {
      type: 'object',
      properties: { specialty: { type: 'string' }, last_name: { type: 'string' }, first_name: { type: 'string' }, zip: { type: 'string' } },
    },
    run: async (a, ctx) => {
      const { findClinicians } = require('@/lib/health-apis');
      let where: { city?: string; state?: string; zip?: string } = { zip: a.zip ? String(a.zip) : undefined };
      if (!where.zip && mayLocate(ctx)) {
        const f = await locate().catch(() => null);
        if (f) where = { city: f.city, state: f.region && f.region.length === 2 ? f.region : stateCode(f.region) };
      }
      const r = await findClinicians({ specialty: a.specialty as string, last: a.last_name as string, first: a.first_name as string, ...where });
      return r.length ? { clinicians: r, note: 'Listed in the NPI Registry means licensed and billing; call to ask if they take new patients and the person’s insurance or a sliding fee.' } : { result: 'No matches nearby. Try a broader specialty or a ZIP code.' };
    },
  },
  {
    // The on-phone graph model (build 50, health-graph/learn.ts): safe, gated hints only; nothing leaves the phone to make them.
    name: 'graph_model_hints',
    consent: 'health',
    label: '🕸️ Patterns',
    description: 'Hints the on-phone model found in the person’s health graph: lab tests and next care steps worth asking a doctor about, possible savings on medicines, refills that may run out, and what people in a similar spot often pay. Already worded safely; repeat them as suggestions to ask about, never as a diagnosis or a risk number.',
    parameters: noArgs,
    run: async (_a, ctx) => {
      const L = require('@/lib/health-graph/learn') as typeof import('@/lib/health-graph/learn');
      const me = activeId();
      // An answer never waits for a model pass: it goes on without the hints, and the pass runs behind it.
      if ((await L.modelId()) && !(await L.modelReady(me))) return { result: 'The on-phone patterns are still being worked out. Answer without them.' };
      // Sent to the person's cloud key: nothing sensitive, as on Home.
      const surface = ctx?.cloud ? 'home' : 'screen';
      // Each hint with its short "because" (the person's own records that made it show).
      const why = (x: { because?: { en: string }[] }) => (x.because ?? []).slice(0, 1).map((b) => ` ${b.en}`).join('');
      const say = (xs: { say: { en: string }; because?: { en: string }[] }[] | null) => (xs ?? []).map((x) => x.say.en + why(x));
      const [labs, steps, visit, early, savings, refills, effects, oop, a1c, soon] = await Promise.all([
        L.missingLabs(me, { surface }),
        L.nextCareSteps(me, { surface }),
        L.visitRiskNudge(me, { surface }),
        L.earlyRiskNudges(me, { surface }),
        L.medicineSavings(me, { surface }),
        L.refillGapRisk(me, { surface }),
        L.possibleSideEffects(me, { surface }),
        L.oopYear(me),
        L.labForecast(me, 'A1c', { surface }),
        L.repeatTooSoon(me, { surface }),
      ]);
      if (labs === null && steps === null && visit === null && savings === null) return { result: 'There is no on-phone model on this phone yet.' };
      const hints = [...say(labs), ...say(steps), ...(visit ? [visit.say.en + why(visit)] : []), ...say(early), ...say(savings), ...say(refills), ...say(effects), ...(oop ? oop.say.map((s) => s.en) : []), ...(a1c ? [a1c.say.en] : []), ...say(soon)];
      return hints.length ? { hints, note: 'Patterns from people with similar records, not a diagnosis. Emergencies always go to 911.' } : { result: 'Nothing stood out.' };
    },
  },
  {
    // Personal baselines (health-graph/learn.ts personalBaselineChanges): learned on the phone from the phone checks.
    name: 'phone_check_changes',
    consent: 'health',
    label: '📉 Changes from usual',
    description: 'Phone checks (walking speed, balance, reaction time, voice, finger taps, breathing rate, peak flow and others) that have stayed above or below the person’s own usual for 2 weeks or more. Not a diagnosis; a change worth mentioning to a doctor.',
    parameters: noArgs,
    run: async () => {
      const { personalBaselineChanges } = require('@/lib/health-graph/learn') as typeof import('@/lib/health-graph/learn');
      const ch = await personalBaselineChanges(activeId());
      return ch?.length ? { changes: ch.map((c) => c.say.en), note: 'Compared with their own usual, not with other people. Worth mentioning to a doctor; never a diagnosis.' } : { result: 'No phone check has moved away from their usual.' };
    },
  },
];

const STATES: Record<string, string> = { alabama: 'AL', alaska: 'AK', arizona: 'AZ', arkansas: 'AR', california: 'CA', colorado: 'CO', connecticut: 'CT', delaware: 'DE', florida: 'FL', georgia: 'GA', hawaii: 'HI', idaho: 'ID', illinois: 'IL', indiana: 'IN', iowa: 'IA', kansas: 'KS', kentucky: 'KY', louisiana: 'LA', maine: 'ME', maryland: 'MD', massachusetts: 'MA', michigan: 'MI', minnesota: 'MN', mississippi: 'MS', missouri: 'MO', montana: 'MT', nebraska: 'NE', nevada: 'NV', 'new hampshire': 'NH', 'new jersey': 'NJ', 'new mexico': 'NM', 'new york': 'NY', 'north carolina': 'NC', 'north dakota': 'ND', ohio: 'OH', oklahoma: 'OK', oregon: 'OR', pennsylvania: 'PA', 'rhode island': 'RI', 'south carolina': 'SC', 'south dakota': 'SD', tennessee: 'TN', texas: 'TX', utah: 'UT', vermont: 'VT', virginia: 'VA', washington: 'WA', 'west virginia': 'WV', wisconsin: 'WI', wyoming: 'WY', 'district of columbia': 'DC', 'puerto rico': 'PR' };
const stateCode = (s?: string) => (s ? STATES[s.toLowerCase()] : undefined);

export const toolByName = (n: string) => SENSOR_TOOLS.find((t) => t.name === n);

/** May this tool run? On the phone, always. For Google, only with the person's consent for its kind of data. */
export const toolAllowed = (t: SensorTool, cloud: boolean) => !cloud || !t.consent || cloudAllows(t.consent);

/** Run one tool safely; errors come back as data the model can explain. `cloud`: the result goes to Google. */
export async function runTool(name: string, args: Record<string, unknown> = {}, cloud = false): Promise<unknown> {
  const t = toolByName(name);
  if (!t) return { error: `No tool named ${name}.` };
  if (!toolAllowed(t, cloud))
    return { error: 'The person has not allowed sending this to the cloud AI. Answer without it. They can allow it in AI settings.' };
  try {
    return (await Promise.race([t.run(args ?? {}, { cloud }), new Promise((_, rej) => setTimeout(() => rej(new Error('Took too long.')), 15000))])) ?? { result: 'nothing found' };
  } catch (e: any) {
    return { error: e?.message ?? 'Could not read that.' };
  }
}

/** For Gemini with a key (function declarations): only the tools the person allowed for Google. */
export const geminiTools = () => [{ functionDeclarations: SENSOR_TOOLS.filter((t) => toolAllowed(t, true)).map((t) => ({ name: t.name, description: t.description, ...(Object.keys(t.parameters.properties).length ? { parameters: t.parameters } : {}) })) }];

/** For Claude with the person's own Anthropic key (tool use): only the tools the person allowed for Anthropic. */
export const anthropicTools = () =>
  SENSOR_TOOLS.filter((t) => toolAllowed(t, true)).map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters as Record<string, unknown> }));

/** For models without function calling (Gemma through Google's API): a plain-text protocol, allowed tools only. */
export const textToolPrompt = () => `You can check the person's phone sensors and data before answering. To check one, reply with ONLY this and nothing else:
\`\`\`tool
{"name":"get_weather","args":{}}
\`\`\`
The app replies with the result and you continue. Available: ${SENSOR_TOOLS.filter((t) => toolAllowed(t, true)).map((t) => `${t.name} (${t.description})`).join('; ')}.`;

export function textToolCalls(reply: string): { name: string; args: Record<string, unknown> }[] {
  const out: { name: string; args: Record<string, unknown> }[] = [];
  for (const m of reply.matchAll(/```\s*tool\s*\n?([\s\S]*?)```/gi)) {
    try {
      const j = JSON.parse(m[1].trim());
      if (j?.name) out.push({ name: String(j.name), args: j.args ?? {} });
    } catch {}
  }
  return out;
}

import { promiseName } from '@/lib/promises';
import AsyncStorage from '@/lib/store';
import { useSyncExternalStore } from 'react';

/**
 * The things people come to Super Health for. Home shows the first three (doctor, medicine, labs)
 * as big doors; each opens a hub (need/[id]) that starts with one big action.
 */
export type NeedId = 'doctor' | 'labs' | 'bills' | 'care' | 'sick' | 'medicine' | 'understand' | 'storm';

export type Need = {
  id: NeedId;
  title: string;
  promise: string;
  sf: string;
  emoji: string;
  intro: string;
  start: string; // feature id
  startLabel?: { title: string; sub: string }; // when the start tool's own name doesn't fit this need
  also: string[]; // feature ids
  learn: string[]; // guide section ids
  links?: { label: string; sub: string; url: string }[]; // outside places that help, shown under Start here
  tint: 'primary' | 'accent' | 'human' | 'danger';
};

export const NEEDS: Need[] = [
  {
    id: 'doctor',
    title: promiseName('doctor'),
    promise: 'Telehealth, urgent care or a clinic, and about what it costs.',
    sf: 'stethoscope',
    emoji: '🩺',
    intro:
      'If someone can’t breathe, has chest pain or signs of a stroke, call 911 now. Otherwise, answer a few questions and we’ll show the right place to go, from a video visit to urgent care or a low-cost clinic, and about what it costs.',
    start: 'triage',
    also: ['nearby', 'coverage', 'visitprep', 'visit', 'translate', 'report', 'call', 'card'],
    learn: ['where', 'telehealth', 'paying'],
    tint: 'danger',
  },
  {
    id: 'medicine',
    title: promiseName('medicine'),
    promise: 'Lower prices, savings and help with bills.',
    sf: 'pills',
    emoji: '💊',
    intro:
      'The same medicine can cost much more at one pharmacy than another. Scan your box or say the name, and we’ll find cheaper ways to get it.',
    start: 'cheaper',
    also: ['aid', 'bill', 'coverage', 'took', 'pharmacy', 'pillscan', 'scan', 'label', 'interactions', 'refills', 'reminders', 'lookups', 'call'],
    learn: ['paying'],
    tint: 'human',
  },
  {
    id: 'labs',
    title: promiseName('labs'),
    promise: 'Low-cost blood tests and what your results mean.',
    sf: 'testtube.2',
    emoji: '🧪',
    intro:
      'No insurance? You can order many common blood tests yourself, often for $29–$59, with no doctor visit. Or a community health center can order them at a price based on your income. Got results? Type a number or take a photo and we’ll show where it sits.',
    start: 'labtests',
    startLabel: { title: 'Pick a test, see the price', sub: 'Cash prices, how to order and the nearest lab.' },
    links: [
      { label: 'Quest: all tests and prices', sub: 'Pick a test, pay online, go to a Quest lab', url: 'https://www.questhealth.com/shop-tests' },
      { label: 'Labcorp OnDemand: all tests and prices', sub: 'Pick a test, pay online, go to a Labcorp lab', url: 'https://www.ondemand.labcorp.com/lab-tests' },
    ],
    // "Which tests do I need" (insights) first, then understanding results.
    also: ['insights', 'labphoto', 'nearby', 'explain', 'coverage', 'report'],
    learn: ['paying'],
    tint: 'accent',
  },
  {
    id: 'bills',
    title: 'Lower a medical bill',
    promise: 'Find mistakes and get bills cut or forgiven.',
    sf: 'doc.text.magnifyingglass',
    emoji: '🧾',
    intro:
      'Medical bills often have mistakes, and most nonprofit hospitals must offer help if you can’t pay. Start with a photo of your bill. We’ll show what’s wrong and write the letter for you.',
    start: 'bill',
    also: ['aid', 'call', 'appeal', 'card', 'coverage', 'explain', 'wins'],
    learn: ['paying'],
    tint: 'primary',
  },
  {
    id: 'care',
    title: 'Find low-cost care',
    promise: 'Get covered or find a clinic you can afford.',
    sf: 'cross.case',
    emoji: '🏥',
    intro:
      'You may qualify for free or low-cost coverage today. If not, community health centers charge based on what you earn. Answer 5 quick questions to see your options.',
    start: 'coverage',
    also: ['nearby', 'aid', 'call', 'card', 'triage'],
    learn: ['paying', 'where'],
    tint: 'accent',
  },
  {
    id: 'sick',
    title: 'I feel sick now',
    promise: 'Know where to go and what it costs.',
    sf: 'stethoscope',
    emoji: '🤒',
    intro:
      'If someone can’t breathe, has chest pain or signs of a stroke, call 911 now. Otherwise, answer a few questions and we’ll show the right place to go and about what it costs.',
    start: 'triage',
    also: ['translate', 'visitprep', 'nearby', 'journal', 'visit', 'pulse', 'night', 'report', 'call'],
    learn: ['where', 'telehealth'],
    tint: 'danger',
  },
  {
    id: 'understand',
    title: 'Understand my health',
    promise: 'Your results and papers, in plain words.',
    sf: 'heart.text.square',
    emoji: '🩺',
    intro:
      'Lab results, letters and doctor notes can be hard to read. Take a photo and we’ll explain it in plain words, in your language. Your photos stay on your phone.',
    start: 'labphoto',
    also: ['snap', 'sensors', 'headsup', 'graph', 'brief', 'memory', 'interview', 'week', 'walktest', 'progress', 'wrapped', 'insights', 'explain', 'ask', 'chat', 'persona', 'report', 'family', 'visit', 'plate', 'menu', 'night', 'hearing', 'vision', 'mood', 'meter', 'checkin', 'widgets', 'simple'],
    learn: ['visit', 'systems'],
    tint: 'primary',
  },
  {
    id: 'storm',
    title: 'Storm and heat safety',
    promise: 'Get ready before the weather hits.',
    sf: 'cloud.bolt',
    emoji: '🌀',
    intro:
      'Heat, storms and bad air can hurt your health, especially with medicines or a long-term condition. Turn on alerts and get your medicines and papers ready now.',
    start: 'alerts',
    also: ['emergency', 'fall', 'refills', 'report', 'reminders'],
    learn: ['florida'],
    tint: 'accent',
  },
];

export const getNeed = (id: string) => NEEDS.find((n) => n.id === id);

/* ---------- chosen needs, saved on this phone ---------- */

const KEY = 'hsl-needs-v1';
let chosen: NeedId[] | null = null; // null = not loaded yet
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

AsyncStorage.getItem(KEY)
  .then((v) => {
    chosen = v ? (JSON.parse(v) as NeedId[]).filter((id) => getNeed(id)) : [];
    emit();
  })
  .catch(() => {
    chosen = [];
    emit();
  });

export function setNeeds(ids: NeedId[]) {
  chosen = ids;
  emit();
  AsyncStorage.setItem(KEY, JSON.stringify(ids)).catch(() => {});
}

/** The needs the person picked in onboarding (empty if none or not loaded yet). */
export function useNeeds(): NeedId[] {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => chosen ?? EMPTY,
    () => EMPTY,
  );
}
const EMPTY: NeedId[] = [];

/** All 6 needs, the chosen ones first. */
export function sortedNeeds(ids: NeedId[]): Need[] {
  return [...NEEDS].sort((a, b) => Number(ids.includes(b.id)) - Number(ids.includes(a.id)));
}

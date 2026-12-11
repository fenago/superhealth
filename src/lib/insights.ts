/**
 * Personal picks: turns a person's My list into things to consider, ask about, explore and save on.
 * Education only. Every pick says why it is there, so people can judge it and take it to a clinician.
 */
import Engine, { type Plan, type PlanItem } from '@/lib/engine';
import { EMPTY_FORM, toProfile, type FormState } from '@/lib/profile';

export type InsightKind = 'ask' | 'consider' | 'explore' | 'save' | 'careful';
export type Insight = {
  id: string;
  kind: InsightKind;
  title: string;
  body: string;
  why: string;
  route?: string;
  params?: Record<string, string>;
  action?: string;
  tone?: 'watch' | 'high';
};

export const KIND_INFO: Record<InsightKind, { title: string; blurb: string; sf: string; emoji: string; tint: 'primary' | 'accent' | 'human' | 'danger' }> = {
  ask: { title: 'Talk over with a doctor', blurb: 'Numbers and topics worth bringing to your next visit.', sf: 'stethoscope', emoji: '🩺', tint: 'danger' },
  consider: { title: 'Things to consider', blurb: 'Tests, habits and options that fit this profile.', sf: 'lightbulb', emoji: '💡', tint: 'primary' },
  careful: { title: 'Be careful with', blurb: 'Supplements and mixes to check with a pharmacist first.', sf: 'exclamationmark.triangle', emoji: '⚠️', tint: 'human' },
  save: { title: 'Ways to pay less', blurb: 'Money-savers that match this situation.', sf: 'dollarsign.circle', emoji: '💵', tint: 'accent' },
  explore: { title: 'Explore in Super Health', blurb: 'Tools picked for this profile.', sf: 'sparkles', emoji: '✨', tint: 'primary' },
};
export const KIND_ORDER: InsightKind[] = ['ask', 'consider', 'careful', 'save', 'explore'];

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const because = (why: string) => {
  if (!why) return '';
  const parts = why.split('; ').slice(0, 2).join(' and ');
  return /^(your|you)\b/i.test(parts) ? `Because of ${parts}.` : `${cap(parts)}.`;
};

/** True when the person has entered enough for picks to mean something. */
export function hasProfile(f: FormState | null): f is FormState {
  return !!f && (!!f.age || f.on.length > 0 || !!f.meds.trim() || Object.values(f.labs).some(Boolean));
}

export type InsightResult = { items: Insight[]; plan: Plan | null; minor: boolean };

export function buildInsights(f: FormState | null): InsightResult {
  if (!hasProfile(f)) return { items: [], plan: null, minor: false };
  const form = { ...EMPTY_FORM, ...f };
  const p = toProfile(form);
  const o = Engine.plan(p);
  const out: Insight[] = [];
  const seen = new Set<string>();
  const push = (i: Insight) => {
    if (seen.has(i.id)) return;
    seen.add(i.id);
    out.push(i);
  };
  const minor = !!o.minor || (p.age > 0 && p.age < 18);
  const on = (id: string) => form.on.includes(id);
  const meds: string[] = p.meds.found.map((x: { typed: string }) => x.typed);
  const a1c = p.lab.a1c ?? 0;
  const glu = p.lab.glu ?? 0;
  const sugarRisk = p.c.sugar || on('f_sugar') || a1c >= 5.7 || glu >= 100;
  const bpRisk = p.c.bp || on('f_bp') || (p.lab.sbp ?? 0) >= 130 || (p.lab.dbp ?? 0) >= 80;

  /* ---------- ask: lab numbers outside the healthy range ---------- */
  for (const l of o.labs) {
    if (l.st === 'ok') continue;
    push({
      id: `lab-${l.name}`,
      kind: 'ask',
      tone: l.st,
      title: `${l.name} ${l.val}: ${l.label}`,
      body: l.mean,
      why: 'Because of the result you entered.',
      route: '/tools/doctor-report',
      action: 'Add to a doctor report',
    });
  }

  if (minor) {
    push({
      id: 'kid-visits',
      kind: 'consider',
      title: 'Yearly well-child checkups and shots',
      body: 'Kids should see a doctor once a year even when healthy, for growth, vision, hearing, development and vaccines. Most are free with Medicaid, CHIP or insurance.',
      why: `Because the age is ${p.age || 'under 18'}.`,
      route: '/guide/kids',
      action: 'Read Kids and family',
    });
    push({
      id: 'kid-cover',
      kind: 'save',
      title: 'Kids qualify for free or low-cost coverage more often',
      body: 'Children’s Medicaid and CHIP cover kids in families earning much more than adult Medicaid allows. Many families who think they earn too much still qualify.',
      why: 'Because this is a child’s profile.',
      route: '/tools/coverage',
      action: 'See what coverage they can get',
    });
    push({
      id: 'kid-dental',
      kind: 'consider',
      title: 'Dentist twice a year, starting by age 1',
      body: 'Cavities are the most common childhood illness and are easy to prevent. Medicaid and CHIP include dental care for kids.',
      why: 'Because this is a child’s profile.',
      route: '/guide/kids',
      action: 'Learn more',
    });
  } else {
    /* ---------- consider: the engine's top 5 ---------- */
    Engine.top5(o, p).forEach((it: PlanItem) =>
      push({
        id: `top-${it.r[1]}`,
        kind: it.r[0].toLowerCase().includes('paying') ? 'save' : 'consider',
        title: it.r[1],
        body: it.r[2],
        why: because(it.why),
        route: '/build',
        action: 'See it in My list',
      }),
    );

    /* ---------- ask: treatments and key tests to bring up ---------- */
    o.rx.slice(0, 3).forEach((it) =>
      push({ id: `rx-${it.r[1]}`, kind: 'ask', title: `Ask about: ${it.r[1]}`, body: it.r[2], why: because(it.why), route: '/build', action: 'See details' }),
    );
    o.tests
      .filter((it) => !seen.has(`top-${it.r[1]}`))
      .slice(0, 4)
      .forEach((it) =>
        push({ id: `test-${it.r[1]}`, kind: 'consider', title: it.r[1], body: it.r[2], why: cap(it.why) + '.', route: '/build', action: 'See details' }),
      );

    /* ---------- careful ---------- */
    o.careful.slice(0, 3).forEach((it) =>
      push({ id: `careful-${it.r[1]}`, kind: 'careful', title: it.r[1], body: cap(it.why) + '.', why: 'Based on the medicines and conditions entered.', route: '/tools/interactions', action: 'Check medicines together' }),
    );

    /* ---------- family history ---------- */
    const fam: [string, string, string][] = [
      ['f_colon', 'Colon cancer screening may start earlier', 'With a parent, brother or sister who had colon cancer, screening often starts at 40, or 10 years before their age at diagnosis.'],
      ['f_breast', 'Breast cancer screening may start earlier', 'A close relative with breast cancer can mean earlier mammograms, and sometimes genetic counseling.'],
      ['f_prostate', 'Talk about prostate screening sooner', 'A father or brother with prostate cancer is a reason to discuss PSA testing in your 40s.'],
      ['f_heart', 'Know your heart numbers early', 'Heart disease in the family is a reason to check cholesterol, Lp(a) and blood pressure, and to ask about a calcium score.'],
      ['f_bone', 'Ask about a bone density scan', 'Osteoporosis in the family can mean an earlier bone scan, plus vitamin D, calcium and strength training.'],
    ];
    fam.forEach(([id, title, body]) => {
      if (on(id)) push({ id: `fam-${id}`, kind: 'ask', title, body, why: 'Because of the family history entered.', route: '/guide/screen', action: 'Read about screenings' });
    });
  }

  /* ---------- save ---------- */
  if (p.noins || p.underins) {
    push({ id: 'cover', kind: 'save', title: 'See what coverage you can get', body: 'Answer 5 questions to check Medicaid, marketplace plans with discounts, and other programs.', why: p.noins ? 'Because there is no health insurance.' : 'Because of high deductibles or copays.', route: '/tools/coverage', action: 'Check now' });
    push({ id: 'clinics', kind: 'save', title: 'Find a sliding-scale clinic', body: 'Community health centers charge based on what you earn, often $20 to $40 a visit.', why: 'Because care without full coverage can cost a lot.', route: '/tools/nearby', action: 'Find care near me' });
    o.pay.slice(0, 2).forEach((it) => push({ id: `pay-${it.r[1]}`, kind: 'save', title: it.r[1], body: it.r[2], why: cap(it.why) + '.', route: '/build', action: 'See more ways to pay less' }));
  }
  if (meds.length) {
    push({ id: 'cheaper', kind: 'save', title: 'Pay less for these medicines', body: `Check generics, coupons and programs for ${meds.slice(0, 3).join(', ')}${meds.length > 3 ? ' and more' : ''}.`, why: 'Because of the medicines entered.', route: '/tools/cheaper', action: 'Find lower prices' });
  }

  /* ---------- explore: tools that fit ---------- */
  if (meds.length >= 2) push({ id: 'x-inter', kind: 'explore', title: 'Check these medicines together', body: `See if ${meds.slice(0, 3).join(', ')} have known interactions or food warnings.`, why: `Because ${meds.length} medicines are listed.`, route: '/tools/interactions', action: 'Check together' });
  if (meds.length) push({ id: 'x-remind', kind: 'explore', title: 'Set medicine reminders', body: 'Get a reminder when it’s time to take them, and a heads-up before you run out.', why: 'Because of the medicines entered.', route: '/tools/reminders', action: 'Set reminders' });
  if (bpRisk) push({ id: 'x-bp', kind: 'explore', title: 'Track blood pressure at home', body: 'Snap a photo of your cuff and we save the numbers and show what they mean. Home readings help your doctor.', why: 'Because of blood pressure in the profile.', route: '/tools/meter', action: 'Save a reading' });
  if (sugarRisk) push({ id: 'x-sugar', kind: 'explore', title: 'See how your plate adds up', body: 'Take a photo of a meal for a rough look at carbs, sugar and portions.', why: 'Because of blood sugar in the profile.', route: '/tools/plate', action: 'Try it' });
  if (p.c.weight || p.muscle || p.aging) push({ id: 'x-steps', kind: 'explore', title: 'Walk a little more each day', body: 'Your phone counts steps automatically. Set a goal that fits.', why: 'Because of the goals and conditions entered.', route: '/tools/steps', action: 'See my steps' });
  if (!o.labs.length && !minor) push({ id: 'x-labs', kind: 'explore', title: 'Add your lab numbers from a photo', body: 'Photograph a lab report and we fill in the numbers, so these picks get more personal.', why: 'Because no lab results are entered yet.', route: '/tools/lab-photo', action: 'Read my lab report' });
  if (p.smoke) push({ id: 'x-smoke', kind: 'consider', title: 'Free help to quit', body: 'Free patches, gum and coaching: 1-800-QUIT-NOW. Quitting at any age helps your heart within weeks.', why: 'Because smoking or vaping is in the profile.', route: '/guide/habits', action: 'Read about quitting' });
  if (p.care) push({ id: 'x-care', kind: 'explore', title: 'Help for caregivers', body: 'Medicare help, memory, falls and planning ahead for an aging parent.', why: 'Because you help care for someone.', route: '/guide/aging', action: 'Read the guide' });
  if (p.black) push({ id: 'x-black', kind: 'explore', title: 'Black health: what to check', body: 'Blood pressure, kidneys, prostate, sickle cell trait, lupus and pregnancy risks.', why: 'Because it was selected in the profile.', route: '/guide/black', action: 'Read the guide' });
  if (p.preg) push({ id: 'x-preg', kind: 'consider', title: 'Pregnancy care is often free', body: 'Medicaid covers pregnancy at higher incomes than usual. Some medicines and supplements are not safe in pregnancy, so check each one.', why: 'Because pregnancy is in the profile.', route: '/guide/women', action: 'Read women’s health' });
  if (p.c.mood) push({ id: 'x-mood', kind: 'consider', title: 'Support for stress and low mood', body: 'Talking to someone helps. Call or text 988 any time if things feel like too much.', why: 'Because low mood or stress is in the profile.', route: '/tools/chat', action: 'Talk it through' });
  push({ id: 'x-report', kind: 'explore', title: 'One page for the doctor', body: 'A clear summary of conditions, medicines, numbers and questions, ready to print or share.', why: 'Because it helps any visit go further.', route: '/tools/doctor-report', action: 'Make the report' });
  push({ id: 'x-chat', kind: 'explore', title: 'Ask the AI about this profile', body: 'Ask “What should I focus on first?” and get answers that know this profile. With the on-phone AI it never leaves the phone.', why: 'Because questions come up after reading a list like this.', route: '/tools/chat', params: { profile: '1' }, action: 'Ask now' });

  return { items: out, plan: o, minor };
}

/** The 3 picks to show on Home: a number to discuss, the top thing to consider, and a tool. */
export function topThree(items: Insight[]): Insight[] {
  const pick = (k: InsightKind) => items.find((i) => i.kind === k);
  return [pick('ask'), pick('consider'), pick('save') ?? pick('explore')].filter((x): x is Insight => !!x);
}

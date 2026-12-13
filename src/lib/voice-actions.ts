/**
 * What hands-free voice mode says for each app request, read from what's saved on the phone:
 * the dose log and reminders, lab results (usual-range words only), medicine prices, the care
 * team's primary doctor and the blood type. Each function returns the words to say (in the app's
 * language) and, where it fits, a screen to open. Nothing here saves or sends anything.
 */
import { translate, type MessageKey, type Vars } from '@/i18n';
import { getBloodType } from '@/lib/blood-type';
import { CARE_COSTS } from '@/lib/care-costs';
import { loadCareTeam } from '@/lib/care-team';
import { dosesOn } from '@/lib/doses';
import type { Lang } from '@/lib/i18n';
import { loadLabSeries, positionWord, usualRange } from '@/lib/lab-store';
import { money, priceCard } from '@/lib/prices';
import { loadReminders, upcoming } from '@/lib/reminders';
import { costPlusPrice, costPlusTotal, STORE_LIST, storeListMatch } from '@/lib/retail-prices';
import { normalize } from '@/lib/rx';
import { isSensitiveName } from '@/lib/sensitive';
import { dialable } from '@/lib/voice-intent';

const LOCALE: Record<Lang, string> = { en: 'en-US', es: 'es-US', ht: 'fr-HT' };
const tr = (lang: Lang) => (key: MessageKey, vars?: Vars) => translate(key, lang, vars);

const timeOf = (d: Date, lang: Lang) => d.toLocaleTimeString(LOCALE[lang], { hour: 'numeric', minute: '2-digit' });
const dateOf = (iso: string | null, lang: Lang) => {
  if (!iso) return '';
  const d = new Date(`${iso}T12:00:00`);
  return isNaN(d.getTime()) ? iso : d.toLocaleDateString(LOCALE[lang], { month: 'long', day: 'numeric', year: 'numeric' });
};

/** "Did I take my pill?": today's logged doses, then the next reminder. */
export async function tookWords(lang: Lang): Promise<string> {
  const t = tr(lang);
  const [doses, reminders] = await Promise.all([dosesOn(), loadReminders().catch(() => [])]);
  const out: string[] = [];
  if (doses.length) out.push(t('voice.tookSome', { list: doses.map((d) => t('voice.tookItem', { med: d.med, time: timeOf(new Date(d.t), lang) })).join(', ') }));
  else out.push(t('voice.tookNone'));
  // The next reminder later today (daily or this weekday), if any.
  const now = new Date();
  const mins = now.getHours() * 60 + now.getMinutes();
  const today = upcoming(reminders)
    .filter((r) => r.repeat === 'daily' || (r.repeat === 'weekly' && r.weekday === now.getDay() + 1) || (r.repeat === 'once' && new Date(r.date ?? 0).toDateString() === now.toDateString()))
    .filter((r) => r.hour * 60 + r.minute > mins)
    .sort((a, b) => a.hour * 60 + a.minute - (b.hour * 60 + b.minute));
  if (today[0]) out.push(t('voice.tookNext', { title: today[0].title, time: timeOf(new Date(2000, 0, 1, today[0].hour, today[0].minute), lang) }));
  if (!doses.length) out.push(t('voice.tookTip'));
  return out.join(' ');
}

/**
 * "Read my last results": each test's newest value, its date and where it sits against the usual
 * range (never a diagnosis). Private tests (HIV, STD, pregnancy, drug screens) are not read aloud.
 */
export async function resultsWords(personId: string, lang: Lang, max = 6): Promise<string> {
  const t = tr(lang);
  const series = await loadLabSeries(personId).catch(() => []);
  if (!series.length) return t('voice.resultsNone');
  const open = series.filter((s) => !s.test?.sensitive && !s.sensitive && !isSensitiveName(s.name || s.test?.name || s.key));
  const hidden = series.length - open.length;
  const out = [t('voice.resultsIntro')];
  for (const s of open.slice(0, max)) {
    const p = s.latest;
    const value = `${p.text}${p.unit ? ` ${p.unit}` : ''}`.trim();
    let line = t('voice.resultsLine', { name: s.name || s.test?.name || s.key, value, date: dateOf(p.date, lang) });
    const r = usualRange(s.key, p);
    if (r && p.value != null) line += ` ${t(`voice.pos_${positionWord(p.value, r)}` as MessageKey)}.`;
    out.push(line);
  }
  if (open.length > max) out.push(t('voice.resultsMore', { n: open.length - max }));
  if (hidden) out.push(t('voice.resultsPrivate', { n: hidden }));
  out.push(t('voice.resultsEnd'));
  return out.join(' ');
}

/**
 * "Find a cheaper price for metformin": the lowest real price we know (Cost Plus Drugs or the
 * store $4 list), else the fair cash range for the generic. Same sources as the Cheaper screen.
 */
export async function priceWords(med: string, lang: Lang): Promise<string> {
  const t = tr(lang);
  const n = await normalize(med).catch(() => ({ ok: false as const, reason: 'offline' as const }));
  if (!n.ok) return n.reason === 'offline' ? t('voice.cheaperOffline') : t('voice.cheaperNone', { med });
  const m = n.med;
  const pick = m.chosen ?? m.products[0];
  const pill = !!pick && /tablet|capsule/i.test(pick.form);
  const qty = 30;
  const qtyText = pill ? t('voice.qtyPills', { n: qty }) : t('voice.qtyOne');
  const name = m.ingredient;
  const real: { price: number; where: string }[] = [];
  const cp = await costPlusPrice(m.ingredient, pick).catch(() => null);
  const cpTotal = cp && pill ? costPlusTotal(cp, qty) : null;
  if (cpTotal != null) real.push({ price: cpTotal, where: 'Mark Cuban Cost Plus Drugs' });
  const store = storeListMatch(m.ingredient, pick);
  if (store && store.strengthListed && (pill || store.perInhaler)) real.push({ price: store.price30, where: STORE_LIST.store });
  if (real.length) {
    const best = real.sort((a, b) => a.price - b.price)[0];
    return t('voice.cheaperBest', { med: name, qty: qtyText, price: money(best.price), where: best.where });
  }
  if (pick) {
    const card = await priceCard(pick, qty).catch(() => null);
    const fair = card?.genericFair ?? card?.brandFair;
    if (fair) return t('voice.cheaperFair', { med: name, qty: card?.perPack ? t('voice.qtyOne') : qtyText, low: money(fair.low), high: money(fair.high) });
  }
  return t('voice.cheaperNone', { med: name });
}

export type DoctorToCall = { name: string; phone: string; tel: string };

/** The care team's primary doctor (or the first doctor with a phone number). */
export async function doctorToCall(personId: string): Promise<DoctorToCall | null> {
  const team = await loadCareTeam(personId).catch(() => []);
  const withPhone = team.filter((m) => dialable(m.phone));
  const doc = withPhone.find((m) => m.isPrimary) ?? withPhone.find((m) => m.kind === 'doctor') ?? withPhone[0];
  if (!doc) return null;
  return { name: doc.name || doc.practice, phone: doc.phone, tel: dialable(doc.phone)! };
}

/** "What's my blood type?" */
export async function bloodWords(personId: string, lang: Lang): Promise<string> {
  const t = tr(lang);
  const b = await getBloodType(personId);
  if (!b || b === 'unknown') return t('voice.bloodUnknown');
  const sign = b.endsWith('+') ? { en: 'positive', es: 'positivo', ht: 'pozitif' }[lang] : { en: 'negative', es: 'negativo', ht: 'negatif' }[lang];
  return t('voice.bloodIs', { type: `${b.slice(0, -1)} ${sign}` });
}

/** "Book a video visit": the typical self-pay price, from the same table as the Doctor hub. */
export function videoWords(lang: Lang): string {
  return translate('voice.videoOpen', lang, { low: money(CARE_COSTS.tele.low), high: money(CARE_COSTS.tele.high) });
}

import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { Platform, Share } from 'react-native';

import { translate, type MessageKey, type Vars } from '@/i18n';
import { ICE_FIELDS, ICE_LABELS, type EmergencyInfo } from '@/lib/emergency';
import type { Lang } from '@/lib/i18n';
import { positionWord, trendOf, usualRange, type LabPoint, type LabSeries } from '@/lib/lab-store';
import { escapeHTML as esc } from '@/lib/pdf';
import { money } from '@/lib/prices';

/**
 * Sharing, on the phone: plain text and links through the system share sheet (React Native Share),
 * and clean one-page PDFs (expo-print + expo-sharing). The person always picks where it goes
 * (Messages, Mail, Files, AirDrop, print). Nothing is uploaded by Super Health.
 *
 * The builders below (labs, visit summary, emergency card, medicine prices, invite, a place) return
 * HTML or text; the <ShareButton/> component in src/components/share-button.tsx wires them to a button.
 */

/** Placeholder until the App Store link is live. Change it here and every invite picks it up. */
export const APP_LINK = 'https://superhealth.app';

export type ShareResult = 'shared' | 'dismissed' | 'failed';

const tr = (lang: Lang, key: MessageKey, vars?: Vars) => translate(key, lang, vars);
const locale = (lang: Lang) => (lang === 'ht' ? 'fr' : lang === 'es' ? 'es-US' : 'en-US');

export function dateWord(d: number | string | Date | null | undefined, lang: Lang, time = false): string {
  if (d == null || d === '') return '';
  // "2026-03-04" is a calendar day: read it as local, not UTC midnight (which shows the day before in the US).
  const v = typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(`${d}T12:00:00`) : new Date(d);
  if (Number.isNaN(v.getTime())) return String(d);
  const opts: Intl.DateTimeFormatOptions = time
    ? { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }
    : { month: 'short', day: 'numeric', year: 'numeric' };
  try {
    return v.toLocaleString(locale(lang), opts);
  } catch {
    return v.toDateString();
  }
}

/* ---------------------------------- senders ---------------------------------- */

/** Text and/or a link through the system share sheet. */
export async function shareText({ message, url, title }: { message: string; url?: string; title?: string }): Promise<ShareResult> {
  try {
    // iOS shows the link as a rich preview when it comes separately; Android only reads `message`.
    const content = Platform.OS === 'ios' && url ? { message, url, title } : { message: url && !message.includes(url) ? `${message}\n${url}` : message, title };
    const r = await Share.share(content, { subject: title, dialogTitle: title });
    return r.action === Share.dismissedAction ? 'dismissed' : 'shared';
  } catch {
    return 'failed';
  }
}

/** Make a PDF from HTML on the phone and open the share sheet. On the web, opens the print dialog. */
export async function sharePDF(html: string, title: string): Promise<ShareResult> {
  try {
    if (Platform.OS === 'web') {
      await Print.printAsync({ html });
      return 'shared';
    }
    const { uri } = await Print.printToFileAsync({ html, margins: { left: 36, right: 36, top: 36, bottom: 36 } });
    if (!(await Sharing.isAvailableAsync())) return 'failed';
    await Sharing.shareAsync(uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: title });
    return 'shared';
  } catch {
    return 'failed';
  }
}

/* --------------------------------- the page --------------------------------- */

const CSS = `
@page{size:letter;margin:0}
*{box-sizing:border-box}
body{font:12.5px/1.5 -apple-system,Helvetica,Arial,sans-serif;color:#14161F;margin:0;padding:28px 32px}
.brand{display:flex;align-items:center;gap:10px;border-bottom:3px solid #2B2477;padding-bottom:10px;margin-bottom:14px}
.logo{width:30px;height:30px;border-radius:8px;background:#2B2477;color:#fff;font-weight:800;font-size:15px;display:flex;align-items:center;justify-content:center}
.bname{font-weight:800;color:#2B2477;font-size:14px;letter-spacing:.2px}
h1{font-size:21px;color:#1A184C;margin:0 0 2px}
.sub{color:#555;font-size:13px;margin:0 0 10px}
h2{font-size:14.5px;color:#2B2477;margin:16px 0 6px;border-bottom:1px solid #ddd;padding-bottom:3px}
table{border-collapse:collapse;width:100%;margin-top:4px}
th,td{border:1px solid #ddd;padding:5px 7px;text-align:left;font-size:12px;vertical-align:top}
th{background:#F3F2FA;color:#1A184C}
.low{color:#B54708;font-weight:700}.high{color:#B42318;font-weight:700}.ok{color:#067647}
.best{background:#ECFDF3;font-weight:700}
ul{margin:4px 0 0 18px;padding:0}li{margin:2px 0}
.privacy{margin-top:16px;padding:8px 10px;border-radius:8px;background:#FFF6ED;color:#7A2E0E;font-size:11.5px}
.foot{margin-top:10px;color:#777;font-size:10.5px}
`;

/** A branded one-page document: Super Health header, title, body, and the footer (date, not-advice, privacy). */
export function brandedPage({ title, subtitle, body, lang, health = true, css = '' }: { title: string; subtitle?: string; body: string; lang: Lang; health?: boolean; css?: string }): string {
  const lines = [health ? `<div class="privacy">${esc(tr(lang, 'share.privacy'))}</div>` : '', `<div class="foot">${esc(tr(lang, 'share.madeWith', { date: dateWord(Date.now(), lang) }))}${health ? ` · ${esc(tr(lang, 'share.notAdvice'))}` : ''}</div>`];
  return `<!DOCTYPE html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(title)}</title><style>${CSS}${css}</style></head><body>
<div class="brand"><div class="logo">S</div><div class="bname">Super Health</div></div>
<h1>${esc(title)}</h1>${subtitle ? `<p class="sub">${esc(subtitle)}</p>` : ''}
${body}
${lines.join('')}
</body></html>`;
}

const list = (items?: string[]) => (items?.length ? `<ul>${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '');
const section = (h: string, inner: string) => (inner ? `<h2>${esc(h)}</h2>${inner}` : '');

/* ----------------------------------- labs ----------------------------------- */

const num = (p: LabPoint) => [p.text, p.unit].filter(Boolean).join(' ');

function rangeText(key: string, p: LabPoint): string {
  if (p.refText) return p.refText;
  const r = usualRange(key, p);
  return r ? `${r[0]}–${r[1]}${p.unit ? ` ${p.unit}` : ''}` : '';
}

function where(key: string, p: LabPoint, lang: Lang): { word: string; cls: string } {
  const r = p.value != null ? usualRange(key, p) : null;
  if (!r || p.value == null) return { word: '', cls: '' };
  const pos = positionWord(p.value, r);
  return pos === 'below' ? { word: tr(lang, 'share.posBelow'), cls: 'low' } : pos === 'above' ? { word: tr(lang, 'share.posAbove'), cls: 'high' } : { word: tr(lang, 'share.posIn'), cls: 'ok' };
}

/** The rows for one report (its results only) or, without a report, the newest result of every test. */
function labRows(series: LabSeries[], reportId?: string): { s: LabSeries; p: LabPoint }[] {
  if (!reportId) return series.map((s) => ({ s, p: s.latest }));
  return series.flatMap((s) => s.points.filter((p) => p.reportId === reportId).slice(-1).map((p) => ({ s, p })));
}

function trendLines(series: LabSeries[], rows: { s: LabSeries }[], lang: Lang): string[] {
  const keys = new Set(rows.map((r) => r.s.key));
  return series
    .filter((s) => keys.has(s.key))
    .map((s) => {
      const tnd = trendOf(s);
      if (!tnd) return '';
      const k = tnd.dir === 'up' ? 'share.trendUp' : tnd.dir === 'down' ? 'share.trendDown' : 'share.trendSteady';
      return tr(lang, k, { test: s.name || s.key, a: num(tnd.first), b: num(tnd.last), from: dateWord(tnd.first.date, lang), to: dateWord(tnd.last.date, lang) });
    })
    .filter(Boolean);
}

export function labsHTML(series: LabSeries[], { reportId, name, lang }: { reportId?: string; name?: string; lang: Lang }): string {
  const rows = labRows(series, reportId);
  const title = name ? tr(lang, 'share.labsFor', { name }) : tr(lang, 'share.labsTitle');
  if (!rows.length) return brandedPage({ title, body: `<p>${esc(tr(lang, 'share.noLabs'))}</p>`, lang });
  const head = ['colTest', 'colResult', 'colUsual', 'colWhere', 'colDate'].map((k) => `<th>${esc(tr(lang, `share.${k}` as MessageKey))}</th>`).join('');
  const body = rows
    .map(({ s, p }) => {
      const w = where(s.key, p, lang);
      return `<tr><td>${esc(s.name || s.key)}</td><td class="${w.cls}">${esc(num(p))}${p.flag ? ` (${esc(p.flag)})` : ''}</td><td>${esc(rangeText(s.key, p))}</td><td class="${w.cls}">${esc(w.word)}</td><td>${esc(dateWord(p.date, lang))}</td></tr>`;
    })
    .join('');
  const trends = trendLines(series, rows, lang);
  const dates = [...new Set(rows.map((r) => r.p.date).filter(Boolean))];
  return brandedPage({
    title,
    subtitle: dates.length === 1 ? dateWord(dates[0], lang) : undefined,
    body: `<table><tr>${head}</tr>${body}</table>${section(tr(lang, 'share.trendTitle'), trends.length ? list(trends) : `<p>${esc(tr(lang, 'share.noTrend'))}</p>`)}`,
    lang,
  });
}

export function labsText(series: LabSeries[], { reportId, name, lang }: { reportId?: string; name?: string; lang: Lang }): string {
  const rows = labRows(series, reportId);
  const title = name ? tr(lang, 'share.labsFor', { name }) : tr(lang, 'share.labsTitle');
  if (!rows.length) return `${title}\n${tr(lang, 'share.noLabs')}`;
  const lines = rows.map(({ s, p }) => {
    const w = where(s.key, p, lang);
    const r = rangeText(s.key, p);
    return `• ${s.name || s.key}: ${num(p)}${r ? ` (${tr(lang, 'share.colUsual').toLowerCase()} ${r})` : ''}${w.word ? `, ${w.word.toLowerCase()}` : ''}${p.date ? `, ${dateWord(p.date, lang)}` : ''}`;
  });
  const trends = trendLines(series, rows, lang);
  return [title, '', ...lines, ...(trends.length ? ['', tr(lang, 'share.trendTitle'), ...trends.map((x) => `• ${x}`)] : []), '', tr(lang, 'share.notAdvice')].join('\n');
}

/* ------------------------------- visit summary ------------------------------- */

/** What a visit summary can hold. Every field is optional; empty ones are left out. */
export type VisitSummary = {
  title?: string;
  /** When the visit was: a timestamp, Date or ISO string. */
  date?: number | string | Date;
  doctor?: string;
  place?: string;
  reason?: string;
  /** What the doctor said, in plain words. */
  said?: string;
  nextSteps?: string[];
  medChanges?: string[];
  followUp?: string;
  questions?: string[];
};

export function visitHTML(v: VisitSummary, lang: Lang): string {
  const facts: [MessageKey, string | undefined][] = [
    ['share.visitWhen', v.date != null ? dateWord(v.date, lang, typeof v.date !== 'string' || v.date.length > 10) : undefined],
    ['share.visitWho', v.doctor],
    ['share.visitWhere', v.place],
    ['share.visitWhy', v.reason],
  ];
  const table = facts.filter(([, x]) => x).map(([k, x]) => `<tr><th style="width:32%">${esc(tr(lang, k))}</th><td>${esc(x!)}</td></tr>`).join('');
  const body = [
    table ? `<table>${table}</table>` : '',
    section(tr(lang, 'share.visitSaid'), v.said ? `<p>${esc(v.said).replace(/\n/g, '<br>')}</p>` : ''),
    section(tr(lang, 'share.visitNext'), list(v.nextSteps)),
    section(tr(lang, 'share.visitMeds'), list(v.medChanges)),
    section(tr(lang, 'share.visitFollow'), v.followUp ? `<p>${esc(v.followUp)}</p>` : ''),
    section(tr(lang, 'share.visitQuestions'), list(v.questions)),
  ].join('');
  return brandedPage({ title: v.title || tr(lang, 'share.visitTitle'), body, lang });
}

export function visitText(v: VisitSummary, lang: Lang): string {
  const out = [v.title || tr(lang, 'share.visitTitle')];
  const add = (k: MessageKey, x?: string) => x && out.push(`${tr(lang, k)}: ${x}`);
  add('share.visitWhen', v.date != null ? dateWord(v.date, lang, typeof v.date !== 'string' || v.date.length > 10) : undefined);
  add('share.visitWho', v.doctor);
  add('share.visitWhere', v.place);
  add('share.visitWhy', v.reason);
  const block = (k: MessageKey, items?: string[]) => items?.length && out.push('', tr(lang, k), ...items.map((x) => `• ${x}`));
  if (v.said) out.push('', tr(lang, 'share.visitSaid'), v.said);
  block('share.visitNext', v.nextSteps);
  block('share.visitMeds', v.medChanges);
  if (v.followUp) out.push('', `${tr(lang, 'share.visitFollow')}: ${v.followUp}`);
  block('share.visitQuestions', v.questions);
  return out.join('\n');
}

/* ------------------------------- emergency card ------------------------------- */

/** The wallet card: bilingual labels (for ER staff and family), QR code when given. */
export function emergencyHTML(v: EmergencyInfo, lang: Lang, qrDataUrl?: string): string {
  const rows = ICE_FIELDS.filter((k) => v[k]).map((k) => `<tr><th style="width:34%">${esc(ICE_LABELS[k])}</th><td>${esc(String(v[k]))}</td></tr>`);
  if (!v.allergies) rows.unshift(`<tr><th>${esc(ICE_LABELS.allergies)}</th><td>${esc(translate('safety.iceNotEntered', lang))}</td></tr>`);
  const calls = v.contacts.filter((x) => x.phone).map((x) => `<tr><th>Call · Llamar</th><td>${esc(`${x.name}${x.relation ? ` (${x.relation})` : ''} ${x.phone}`)}</td></tr>`);
  const body = `<div class="card"><div class="top"><div><div class="ice">EMERGENCY · EMERGENCIA</div><div class="who">${esc(v.name)}</div></div>${qrDataUrl ? `<img src="${qrDataUrl}" width="130" height="130"/>` : ''}</div>
<table>${rows.join('')}${calls.join('')}</table><p class="foot">Scan the code with any phone camera to read this card. Cut out, fold and keep in your wallet.</p></div>`;
  return brandedPage({
    title: tr(lang, 'share.iceTitle'),
    body,
    lang,
    css: '.card{border:3px solid #B42318;border-radius:12px;padding:14px;max-width:560px}.top{display:flex;justify-content:space-between;align-items:flex-start;gap:12px}.ice{color:#B42318;font-weight:900;font-size:18px;letter-spacing:1px}.who{font-size:16px;font-weight:700;margin:2px 0 6px}',
  });
}

/* ------------------------------- medicine prices ------------------------------- */

/** One row of a price comparison (same shape as PriceItem in components/charts.tsx). */
export type PriceRow = { label: string; low: number; high?: number; note?: string; estimate?: boolean };

const priceWord = (r: PriceRow) => (r.high != null && r.high > r.low ? `${money(r.low)}–${money(r.high)}` : money(r.low));

export function pricesHTML({ title, items, note }: { title: string; items: PriceRow[]; note?: string }, lang: Lang): string {
  const best = Math.min(...items.map((x) => x.low));
  const rows = items
    .map((r) => `<tr class="${r.low === best ? 'best' : ''}"><td>${esc(r.label)}${r.note ? `<br><small>${esc(r.note)}</small>` : ''}</td><td>${esc(priceWord(r))}${r.estimate ? ` <small>(${esc(tr(lang, 'share.pricesEstimate'))})</small>` : ''}</td></tr>`)
    .join('');
  const lowest = items.find((x) => x.low === best);
  const body = `${lowest ? `<p><b>${esc(tr(lang, 'share.pricesLowest', { label: lowest.label, price: priceWord(lowest) }))}</b></p>` : ''}
<table><tr><th>${esc(tr(lang, 'share.colWhereBuy'))}</th><th>${esc(tr(lang, 'share.colPrice'))}</th></tr>${rows}</table>
${note ? `<p>${esc(note)}</p>` : ''}<p class="foot">${esc(tr(lang, 'share.pricesCheck'))}</p>`;
  return brandedPage({ title: tr(lang, 'share.pricesTitle'), subtitle: title, body, lang, health: false });
}

export function pricesText({ title, items, note }: { title: string; items: PriceRow[]; note?: string }, lang: Lang): string {
  const best = Math.min(...items.map((x) => x.low));
  return [
    title,
    ...items.map((r) => `• ${r.label}: ${priceWord(r)}${r.estimate ? ` (${tr(lang, 'share.pricesEstimate')})` : ''}${r.low === best && items.length > 1 ? ' ✓' : ''}`),
    note ?? '',
    tr(lang, 'share.pricesCheck'),
    `Super Health: ${APP_LINK}`,
  ]
    .filter(Boolean)
    .join('\n');
}

/* ---------------------------------- invite ---------------------------------- */

export const inviteText = (lang: Lang) => tr(lang, 'share.inviteMsg', { link: APP_LINK });

/* ---------------------------------- a place ---------------------------------- */

export type SharePlace = {
  name: string;
  address?: string;
  phone?: string;
  /** One extra line, like the usual price or "Open now". */
  note?: string;
  /** What Maps should search for. Defaults to the address, else the name. No coordinates are shared. */
  mapsQuery?: string;
};

export const mapsLink = (q: string) => `https://maps.apple.com/?q=${encodeURIComponent(q)}`;

export function placeText(p: SharePlace, lang: Lang): { message: string; url: string } {
  const url = mapsLink(p.mapsQuery || p.address || p.name);
  const message = [p.name, p.address, p.phone, p.note, tr(lang, 'share.placeMaps', { url })].filter(Boolean).join('\n');
  return { message, url };
}

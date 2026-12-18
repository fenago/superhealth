/**
 * Reading pill-bottle labels (tools/cabinet.tsx) and pharmacy receipts or shelf tags
 * (tools/receipt.tsx). The AI on the phone reads the photo and answers in JSON; these helpers clean
 * that JSON, and also read the plain text the AI copies off the label, so a missing or garbled field
 * can still be filled by simple rules. Pure, tested by scripts/sensor-camera-selftest.ts.
 */
import { fixOcrDigits, fixWordLetters } from '@/lib/reader/ocr-fix';

export type Bottle = {
  drug: string;
  strength?: string;
  directions?: string;
  rxNumber?: string;
  pharmacy?: string;
  prescriber?: string;
  /** YYYY-MM-DD */
  filled?: string;
  /** YYYY-MM-DD (a month-only date becomes the last day of that month). */
  expires?: string;
  quantity?: number;
};

export type ReceiptItem = {
  drug: string;
  strength?: string;
  quantity?: number;
  /** What was paid, in dollars. */
  price?: number;
  daysSupply?: number;
};

const clip = (s: unknown, n = 120) =>
  String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, n);
const nul = (s: string) => (!s || /^(null|none|n\/a|unknown|-)$/i.test(s) ? undefined : s);

/** "$12.99", "12.99", "USD 4" → 12.99. undefined when it isn't money. */
export function parseMoney(v: unknown): number | undefined {
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 && v < 100_000 ? Math.round(v * 100) / 100 : undefined;
  const m = String(v ?? '')
    .replace(/,(?=\d{3}\b)/g, '')
    .match(/\$?\s*(\d+(?:[.,]\d{1,2})?)/);
  if (!m) return undefined;
  const n = Number(m[1].replace(',', '.'));
  return Number.isFinite(n) && n < 100_000 ? Math.round(n * 100) / 100 : undefined;
}

/** "20MG", "20 mg", "0.5 MG/ML", "90 mcg" → "20 mg" style. */
export function parseStrength(v: unknown): string | undefined {
  const m = String(v ?? '').match(/(\d+(?:\.\d+)?)\s*(mg|mcg|µg|g|ml|units?|iu|%|meq)\b(\s*\/\s*\d*\s*(?:ml|act|actuation|puff|hr|h))?/i);
  if (!m) return undefined;
  const unit = m[2].toLowerCase().replace('µg', 'mcg').replace(/^units?$/, 'units');
  return `${m[1]} ${unit}${m[3] ? m[3].replace(/\s+/g, '').toLowerCase() : ''}`;
}

const pad = (n: number) => String(n).padStart(2, '0');
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const year4 = (y: number) => (y < 100 ? 2000 + y : y);

/**
 * A label date as YYYY-MM-DD: "01/15/2026", "1-15-26", "2026-01-15", "Jan 15, 2026", or a
 * month-only "05/2027" / "May 2027" (the last day of that month, as expiry dates mean).
 */
export function parseDate(v: unknown): string | undefined {
  const s = String(v ?? '').trim();
  let m = s.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/);
  if (m) return valid(+m[1], +m[2], +m[3]);
  m = s.match(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})\b/);
  if (m) return valid(year4(+m[3]), +m[1], +m[2]);
  const MON = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
  m = s.match(/\b([a-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})\b/i);
  if (m && MON.includes(m[1].toLowerCase())) return valid(+m[3], MON.indexOf(m[1].toLowerCase()) + 1, +m[2]);
  m = s.match(/\b(\d{1,2})[/.-](\d{4}|\d{2})\b/);
  if (m && +m[1] >= 1 && +m[1] <= 12) {
    const y = year4(+m[2]);
    return valid(y, +m[1], lastDay(y, +m[1]));
  }
  m = s.match(/\b([a-z]{3})[a-z]*\.?\s+(\d{4})\b/i);
  if (m && MON.includes(m[1].toLowerCase())) {
    const mo = MON.indexOf(m[1].toLowerCase()) + 1;
    return valid(+m[2], mo, lastDay(+m[2], mo));
  }
  return undefined;
}
function valid(y: number, m: number, d: number): string | undefined {
  if (y < 1990 || y > 2100 || m < 1 || m > 12 || d < 1 || d > lastDay(y, m)) return undefined;
  return `${y}-${pad(m)}-${pad(d)}`;
}

const posInt = (v: unknown, max = 2000): number | undefined => {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').match(/\d+(?:\.\d+)?/)?.[0]);
  return Number.isFinite(n) && n > 0 && n <= max ? Math.round(n) : undefined;
};

/** Words that are never a medicine name (label furniture). */
const NOT_DRUG = /^(rx|qty|quantity|refills?|take|use|apply|inhale|instill|dr\.?|doctor|prescriber|pharmacy|filled|date|discard|exp|expires|patient|for|caution|warning|total|subtotal|tax|price|you pay|your price|amount|change|cash|visa|copay|savings?|insurance|store|tel|phone)\b/i;

/**
 * Read the plain text of a pharmacy label (as the AI copied it) into fields. Handles the usual
 * layouts: "RX# 1234567", "Dr. Ana Ruiz", "Qty: 30", "Filled 01/15/2026", "Discard after 01/15/2027",
 * a "TAKE 1 TABLET…" line, and the drug as "ATORVASTATIN 20MG TAB" or "Atorvastatin Calcium 20 mg".
 */
export function parseLabelText(text: string): Bottle | null {
  // A scan's slips in numbers ("5OO MG", "QTY: 6O", "O9/01/2026") are undone first (reader/ocr-fix.ts).
  const lines = fixWordLetters(fixOcrDigits(String(text ?? '')))
    .split(/\r?\n|\s{3,}|\s\|\s/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (!lines.length) return null;
  const all = lines.join('\n');
  const b: Bottle = { drug: '' };
  const rx = all.match(/\bRx\s*(?:#|no\.?|number|num)?\s*[:#]?\s*([A-Z]?\d[\d-]{4,})/i);
  if (rx) b.rxNumber = rx[1];
  const qty = all.match(/\b(?:qty|quantity|cant(?:idad)?|#)\s*[:.]?\s*(\d{1,4})\b/i);
  if (qty) b.quantity = posInt(qty[1]);
  const doc = all.match(/\b(?:(?:PRESCRIBER|[Pp]rescriber|[Pp]rescribed by|[Dd]octor)\s*[:.]?\s*|D[Rr](?:\.\s*|\s+))((?:D[Rr]\.?\s+)?[A-Z][A-Za-z'.-]+(?:[ \t]+[A-Z][A-Za-z'.-]+){0,2})/);
  // "John Sample MD": the credential is not part of the name.
  if (doc) b.prescriber = clip(doc[1].replace(/^dr\.?\s*/i, 'Dr. ').replace(/\s+(?:MD|DO|NP|PA|PA-C|APRN|FNP|DDS|DMD|PharmD)$/, ''), 60).replace(/^(?!Dr\.)/, 'Dr. ');
  for (const l of lines) {
    if (!b.filled && /\b(fill(ed)?|date filled|fill date|dispensed)\b/i.test(l)) b.filled = parseDate(l);
    if (!b.expires && /\b(discard|exp(ires|iration)?|use by|use before|beyond use)\b/i.test(l)) b.expires = parseDate(l);
    if (!b.directions && /^(take|use|apply|inhale|instill|place|insert|inject|chew|dissolve|tome|pran)\b/i.test(l)) b.directions = clip(l, 200);
    if (!b.pharmacy && /\b(pharmacy|farmacia|cvs|walgreens|walmart|publix|rite aid|kroger|costco|target|heb|safeway|duane reade|sam's club|amazon)\b/i.test(l)) b.pharmacy = clip(l.replace(/\s*(tel|phone|ph)\b.*$/i, ''), 60);
  }
  // A dated line with no label word: first one is the fill date.
  if (!b.filled) {
    const d = lines.find((l) => !/\b(discard|exp|use by|dob|birth)\b/i.test(l) && parseDate(l));
    if (d) b.filled = parseDate(d);
  }
  // The drug: the first line with a strength that isn't label furniture, else the first plain-word line.
  const withStrength = lines.find((l) => parseStrength(l) && !NOT_DRUG.test(l) && /[a-z]{3,}/i.test(l));
  const drugLine = withStrength ?? lines.find((l) => /^[A-Za-z][A-Za-z -]{3,}$/.test(l) && !NOT_DRUG.test(l) && !/\b(pharmacy|cvs|walgreens|walmart)\b/i.test(l));
  if (drugLine) {
    b.strength = parseStrength(drugLine);
    b.drug = cleanDrug(drugLine);
  }
  return b.drug ? b : null;
}

/** "ATORVASTATIN CALCIUM 20MG TAB" → "Atorvastatin Calcium". */
export function cleanDrug(s: string): string {
  const head = fixWordLetters(String(s ?? ''))
    .replace(/^\s*(rx\s*#?\s*[\w-]+|\d{5,})\s*/i, '')
    .split(/\s(?=\d)|\d+(?:\.\d+)?\s*(?:mg|mcg|ml|g|units?|%)\b/i)[0]
    .replace(/\b(tabs?|tablets?|caps?|capsules?|oral|ea|ct)\b\.?/gi, '')
    .replace(/[^A-Za-zÀ-ÿ /-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return head
    .toLowerCase()
    .replace(/\b([a-zà-ÿ])/g, (m) => m.toUpperCase())
    .slice(0, 60);
}

/** One bottle from the AI's JSON, cleaned. null when there is no readable name. */
export function normalizeBottle(j: unknown): Bottle | null {
  if (!j || typeof j !== 'object') return null;
  const o = j as Record<string, unknown>;
  const raw = nul(clip(o.drug ?? o.name, 80));
  const fromText = typeof o.text === 'string' ? parseLabelText(o.text) : null;
  const drug = raw ? cleanDrug(raw) || raw : fromText?.drug;
  if (!drug) return null;
  const b: Bottle = {
    drug,
    strength: parseStrength(o.strength) ?? parseStrength(raw) ?? fromText?.strength,
    directions: nul(clip(o.directions, 200)) ?? fromText?.directions,
    rxNumber: nul(clip(o.rx_number ?? o.rx, 20)) ?? fromText?.rxNumber,
    pharmacy: nul(clip(o.pharmacy, 60)) ?? fromText?.pharmacy,
    prescriber: nul(clip(o.prescriber, 60)) ?? fromText?.prescriber,
    filled: parseDate(o.filled ?? o.fill_date) ?? fromText?.filled,
    expires: parseDate(o.expires ?? o.expiry ?? o.discard_after) ?? fromText?.expires,
    quantity: posInt(o.quantity) ?? fromText?.quantity,
  };
  return b;
}

/** Every bottle in the AI's answer: { "bottles": [...] } or a bare array or a single bottle. */
export function normalizeBottles(j: unknown): Bottle[] {
  const arr = Array.isArray(j) ? j : j && typeof j === 'object' && Array.isArray((j as { bottles?: unknown }).bottles) ? (j as { bottles: unknown[] }).bottles : j ? [j] : [];
  return arr.map(normalizeBottle).filter((b): b is Bottle => !!b).slice(0, 30);
}

const DAY = 86_400_000;

/**
 * Expired (past the "discard after" date) or old (no expiry printed and filled over a year ago).
 * `today` is YYYY-MM-DD.
 */
export function bottleAge(b: Pick<Bottle, 'expires' | 'filled'>, today: string): 'expired' | 'old' | null {
  if (b.expires) return b.expires < today ? 'expired' : null;
  if (b.filled && Date.parse(today) - Date.parse(b.filled) > 365 * DAY) return 'old';
  return null;
}

/* --------------------------------- receipts --------------------------------- */

const PRICE_WORD = /\b(you pay|your price|price|amount|total|copay|co-pay|paid|balance|precio|total a pagar|pri)\b/i;
const SKIP_PRICE = /\b(saved|savings|you saved|retail|regular|reg\.?|was|insurance paid|plan paid|discount|tax|change|cash tendered|ahorro)\b/i;

/**
 * Read a pharmacy receipt or shelf tag into items. Each item starts at a line with a drug and a
 * strength ("ATORVASTATIN 20MG TAB"). Quantity from "QTY 30", "#30", "30 TABS" or "30 EA"; days from
 * "30 DAY SUPPLY" or "DS 30"; price from the money on that line, or the next "Your price / Total /
 * Copay" line before the next drug. Savings and "retail" lines are never taken as the price.
 */
export function parseReceiptText(text: string): ReceiptItem[] {
  const lines = String(text ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const items: ReceiptItem[] = [];
  let cur: ReceiptItem | null = null;
  const qtyOf = (l: string) => posInt(l.match(/\b(?:qty|quantity)\s*[:.]?\s*(\d{1,4})\b/i)?.[1] ?? l.match(/#\s*(\d{1,4})\b/)?.[1] ?? l.match(/\b(\d{1,4})\s*(?:tabs?|tablets?|caps?|capsules?|ea|ct|count|pills?)\b/i)?.[1]);
  const daysOf = (l: string) => posInt(l.match(/\b(\d{1,3})\s*-?\s*day(?:s)?\s*(?:supply)?\b/i)?.[1] ?? l.match(/\b(?:ds|days? supply)\s*[:.]?\s*(\d{1,3})\b/i)?.[1], 366);
  const moneyOn = (l: string) => {
    const all = [...l.matchAll(/\$\s*(\d+(?:\.\d{2})?)|\b(\d+\.\d{2})\b/g)].map((m) => Number(m[1] ?? m[2]));
    return all.length ? all[all.length - 1] : undefined;
  };
  for (const l of lines) {
    const strength = parseStrength(l);
    const isDrug = !!strength && /[a-z]{4,}/i.test(l.replace(/\b(mg|mcg|tabs?|tablets?|caps?|capsules?|qty|day|supply)\b/gi, '')) && !SKIP_PRICE.test(l) && !/^(qty|quantity|ds|days?)\b/i.test(l);
    if (isDrug) {
      if (cur) items.push(cur);
      cur = { drug: cleanDrug(l), strength };
      const q = qtyOf(l.replace(/\d+(?:\.\d+)?\s*(?:mg|mcg|ml|g|units?)\b/gi, ''));
      if (q) cur.quantity = q;
      const d = daysOf(l);
      if (d) cur.daysSupply = d;
      const p = moneyOn(l.replace(/\d+(?:\.\d+)?\s*(?:mg|mcg|ml|g|units?)\b/gi, ''));
      if (p != null && (/\$/.test(l) || /\d\.\d{2}\b/.test(l))) cur.price = p;
      continue;
    }
    if (!cur) continue;
    if (!cur.quantity) {
      const q = qtyOf(l);
      if (q) cur.quantity = q;
    }
    if (!cur.daysSupply) {
      const d = daysOf(l);
      if (d) cur.daysSupply = d;
    }
    if (SKIP_PRICE.test(l)) continue;
    if (PRICE_WORD.test(l)) {
      const p = moneyOn(l);
      if (p != null) cur.price = p;
    }
  }
  if (cur) items.push(cur);
  return items.filter((x) => x.drug).slice(0, 20);
}

/** One receipt item from the AI's JSON, cleaned, with the label text as a backup. */
export function normalizeReceipt(j: unknown): ReceiptItem[] {
  if (!j || typeof j !== 'object') return [];
  const o = j as Record<string, unknown>;
  const arr = Array.isArray(o.items) ? o.items : Array.isArray(j) ? (j as unknown[]) : [o];
  const fromAI = arr
    .map((x) => {
      if (!x || typeof x !== 'object') return null;
      const r = x as Record<string, unknown>;
      const raw = nul(clip(r.drug ?? r.name, 80));
      if (!raw) return null;
      const it: ReceiptItem = {
        drug: cleanDrug(raw) || raw,
        strength: parseStrength(r.strength) ?? parseStrength(raw),
        quantity: posInt(r.quantity ?? r.qty),
        price: parseMoney(r.price ?? r.paid),
        daysSupply: posInt(r.days_supply ?? r.days, 366),
      };
      return it;
    })
    .filter((x): x is ReceiptItem => !!x);
  if (fromAI.length) {
    // Fill gaps from the copied text, item by item, when the names line up.
    const text = typeof o.text === 'string' ? parseReceiptText(o.text) : [];
    return fromAI.map((it) => {
      const t = text.find((x) => x.drug.toLowerCase().split(' ')[0] === it.drug.toLowerCase().split(' ')[0]);
      return t ? { ...t, ...Object.fromEntries(Object.entries(it).filter(([, v]) => v !== undefined)) } as ReceiptItem : it;
    });
  }
  return typeof o.text === 'string' ? parseReceiptText(o.text) : [];
}

/**
 * Saving for a year when switching from what was paid to the cheapest price for the same fill.
 * `days` is how long one fill lasts (30 when unknown). 0 when the cheaper price isn't cheaper.
 */
export function yearlySaving(paid: number, cheapest: number, days = 30): number {
  if (!(paid > 0) || !(cheapest >= 0) || cheapest >= paid) return 0;
  const fills = 365 / Math.max(1, Math.min(366, days));
  return Math.round((paid - cheapest) * fills);
}

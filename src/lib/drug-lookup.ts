import Engine from '@/lib/engine';
import { EMPTY_FORM, loadForm, saveForm } from '@/lib/profile';

/**
 * Look up a medicine from the barcode on its box, using the FDA's free public drug database (openFDA).
 * Only the barcode number is sent; nothing about the person.
 *
 * Over-the-counter boxes carry a UPC-A barcode whose middle 10 digits are the National Drug Code (NDC)
 * when the first digit is 3. The 10 digits can be split 4-4-2, 5-3-2 or 5-4-1, so all three are tried.
 */
export type Drug = {
  brand: string;
  generic: string;
  type: string; // e.g. "HUMAN OTC DRUG"
  form?: string;
  ingredients: { name: string; strength: string }[];
  ndc: string;
};

export function ndcCandidates(code: string): string[] {
  let d = code.replace(/\D/g, '');
  if (d.length === 13 && d.startsWith('0')) d = d.slice(1); // EAN-13 form of a UPC-A
  if (d.length === 12 && d.startsWith('3')) d = d.slice(1, 11); // UPC-A: drop the 3 and the check digit
  else if (d.length === 11) d = d.slice(0, 10); // some scanners drop the leading digit
  if (d.length !== 10) return [];
  return [`${d.slice(0, 4)}-${d.slice(4, 8)}-${d.slice(8)}`, `${d.slice(0, 5)}-${d.slice(5, 8)}-${d.slice(8)}`, `${d.slice(0, 5)}-${d.slice(5, 9)}-${d.slice(9)}`];
}

export async function lookupBarcode(code: string): Promise<Drug | null> {
  const cands = ndcCandidates(code);
  if (!cands.length) return null;
  const q = cands.map((n) => `packaging.package_ndc:"${n}"`).join('+');
  const res = await fetch(`https://api.fda.gov/drug/ndc.json?search=${q}&limit=1`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('lookup failed');
  const r = (await res.json()).results?.[0];
  if (!r) return null;
  const pkg = (r.packaging ?? []).find((p: { package_ndc: string }) => cands.includes(p.package_ndc));
  return {
    brand: r.brand_name ?? '',
    generic: r.generic_name ?? '',
    type: r.product_type ?? '',
    form: r.dosage_form,
    ingredients: (r.active_ingredients ?? []).map((a: { name: string; strength: string }) => ({ name: a.name, strength: a.strength })),
    ndc: pkg?.package_ndc ?? cands[0],
  };
}

const cap = (s: string) => s.toLowerCase().replace(/\b\w/g, (m) => m.toUpperCase());
export const niceName = (s: string) => cap(s.replace(/\s+/g, ' ').trim());

/** Rows of the full list whose name mentions one of the medicine's ingredients. */
export function listRows(name: string) {
  const words = name.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 4);
  return Engine.D.filter((r) => words.some((w) => r[1].toLowerCase().includes(w))).slice(0, 5);
}

/** Add a medicine name to My list's medicines box (no duplicates). */
export async function addToMyMeds(name: string) {
  const f = (await loadForm()) ?? EMPTY_FORM;
  const list = f.meds.split(/[,;\n]/).map((s) => s.trim()).filter(Boolean);
  if (!list.some((m) => m.toLowerCase() === name.toLowerCase())) list.push(name);
  await saveForm({ ...f, meds: list.join(', ') });
}

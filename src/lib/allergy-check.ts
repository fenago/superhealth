/**
 * A medicine they ask about, checked against their own allergies and side effects, in code. Asked "Can I take
 * Bactrim?", the small AI on the phone said "ask your doctor" and never said Bactrim is a sulfa drug, while
 * their records list a sulfa allergy (scripts/chat-real-answers.ts). Not a diagnosis: a reason to ask first.
 */
import { normalize } from '@/lib/red-flags';

/** Medicine families: what an allergy to one says about the others. Brand and generic names, lower case. */
const FAMILIES: { family: string; allergy: RegExp; drugs: RegExp }[] = [
  { family: 'sulfa', allergy: /\b(sulfa\w*|sulfonamide\w*|sulfamethoxazole|bactrim|septra)\b/, drugs: /\b(bactrim|septra|sulfamethoxazole|smz|smx|tmp ?smx|sulfasalazine|azulfidine|sulfadiazine|silvadene)\b/ },
  { family: 'penicillin', allergy: /\b(penicillin\w*|amoxicillin|amoxil|ampicillin|augmentin)\b/, drugs: /\b(penicillin|pen ?vk|amoxicillin|amoxil|augmentin|ampicillin|dicloxacillin|nafcillin|piperacillin|amoxicilina|penicilina)\b/ },
  { family: 'cephalosporin', allergy: /\b(cephalosporin\w*|cephalexin|keflex|cefdinir|ceftriaxone|cefuroxime)\b/, drugs: /\b(cephalexin|keflex|cefdinir|omnicef|cefuroxime|ceftin|ceftriaxone|rocephin|cefadroxil|cefalexina)\b/ },
  { family: 'ACE inhibitor', allergy: /\b(ace inhibitor\w*|lisinopril|enalapril|ramipril|benazepril|captopril|quinapril|fosinopril)\b/, drugs: /\b(lisinopril|prinivil|zestril|zestoretic|enalapril|vasotec|ramipril|altace|benazepril|lotensin|captopril|quinapril|accupril|fosinopril|perindopril|trandolapril|moexipril)\b/ },
  { family: 'NSAID pain reliever', allergy: /\b(nsaids?|ibuprofen|advil|motrin|naproxen|aleve|celecoxib|celebrex|diclofenac|meloxicam)\b/, drugs: /\b(ibuprofen|advil|motrin|naproxen|aleve|naprosyn|celecoxib|celebrex|diclofenac|voltaren|meloxicam|mobic|ketorolac|toradol|ibuprofeno|naproxeno)\b/ },
  { family: 'opioid', allergy: /\b(opioid\w*|opiate\w*|codeine|morphine|hydrocodone|oxycodone|tramadol)\b/, drugs: /\b(codeine|tylenol (with codeine|3|#3)|morphine|hydrocodone|vicodin|norco|oxycodone|percocet|oxycontin|tramadol|ultram|codeina)\b/ },
  { family: 'fluoroquinolone', allergy: /\b(fluoroquinolone\w*|quinolone\w*|cipro\w*|levofloxacin|levaquin)\b/, drugs: /\b(cipro|ciprofloxacin|levaquin|levofloxacin|moxifloxacin|avelox)\b/ },
  { family: 'macrolide', allergy: /\b(macrolide\w*|azithromycin|zithromax|z ?pak|erythromycin|clarithromycin)\b/, drugs: /\b(azithromycin|zithromax|z ?pak|erythromycin|clarithromycin|biaxin|azitromicina)\b/ },
  { family: 'statin', allergy: /\b(statins?|atorvastatin|lipitor|simvastatin|zocor|rosuvastatin|crestor|pravastatin)\b/, drugs: /\b(atorvastatin|lipitor|simvastatin|zocor|rosuvastatin|crestor|pravastatin|pravachol|lovastatin)\b/ },
];

export type AllergyRow = { substance: string; reaction?: string | null; type?: string | null };
export type Clash = { drug: string; substance: string; reaction: string; sideEffect: boolean; family: string };

/** Only a question about taking or using a medicine ("can I take Bactrim?", "is Augmentin safe for me?"). */
const ABOUT_TAKING = /\b(take|taking|took|use|using|give|safe|ok|okay|allowed|prescribed|start|starting|switch|instead|puedo|tomar|usar|seguro|mwen ka|pran|bon pou)\b/;
/** About the past ("why did I stop lisinopril?"): no warning. */
const PAST = /\b(why did|did i|when did|stopped|stop taking|history|used to)\b/;

/** The medicines named in a question that share a family with something they reacted to. */
export function allergyClash(question: string, allergies: readonly AllergyRow[]): Clash[] {
  const q = normalize(question);
  if (!ABOUT_TAKING.test(q) || PAST.test(q)) return [];
  const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);
  const out: Clash[] = [];
  for (const a of allergies) {
    const sub = normalize(a.substance ?? '');
    if (!sub) continue;
    for (const f of FAMILIES) {
      if (!f.allergy.test(sub)) continue;
      const m = f.drugs.exec(q);
      if (m) out.push({ drug: cap(m[0]), substance: a.substance, reaction: String(a.reaction ?? ''), sideEffect: a.type === 'side_effect', family: f.family });
    }
    // The very medicine they reacted to, by its own name ("can I take lisinopril again?").
    const own = sub.split(/[\s(),]+/).find((w) => w.length > 4 && !/^(drugs?|allerg\w*|tablets?)$/.test(w) && new RegExp(`\\b${w}\\b`).test(q));
    if (own && !out.some((c) => c.substance === a.substance)) out.push({ drug: cap(own), substance: a.substance, reaction: String(a.reaction ?? ''), sideEffect: a.type === 'side_effect', family: '' });
  }
  return out.filter((c, i) => out.findIndex((d) => d.drug.toLowerCase() === c.drug.toLowerCase() && d.substance === c.substance) === i);
}

/** For the AI: the check said first, never "it is fine". */
export function clashRule(c: readonly Clash[]): string {
  if (!c.length) return '';
  const lines = c.map(
    (x) =>
      `They asked about ${x.drug}. Their records list ${x.sideEffect ? 'a side effect from' : 'an allergy to'} ${x.substance}${x.reaction ? ` (${x.reaction})` : ''}.${x.family ? ` ${x.drug} is a ${x.family} medicine, the same family.` : ''}`,
  );
  return `ALLERGY CHECK by the app (say this first, in bold, and never say it is fine to take): ${lines.join(' ')} Say to ask a pharmacist or their doctor before taking it; the pharmacist's advice is free.`;
}

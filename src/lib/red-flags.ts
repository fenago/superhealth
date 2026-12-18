/**
 * Emergency and crisis words, checked by code (not by the AI) on everything a person types or says
 * to the AI: chat, ask, mood, check-in and the mic. A match shows a pinned 911 or 988 card before,
 * and whatever, the AI answers. See docs/audits/2026-12-12/clinical.md (Doctor and AI Blockers).
 *
 * The lists are English, Spanish and Haitian Creole. They lean toward showing the card: a card on
 * "what are the signs of a heart attack?" is fine; missing "me duele el pecho" is not.
 * NEEDS CLINICIAN REVIEW: a bilingual clinician should sign off every phrase (clinical.md, item 3).
 *
 * Text is lowercased, accents are removed (so "corazón" = "corazon", "pwatrin" = "pwatrin") and
 * curly apostrophes become straight ones before matching. Keep this file free of app imports so a
 * plain node/tsx script can test it.
 */

export type RedFlagLevel = '911' | '988';
export type RedFlagReason =
  | 'chest'
  | 'breathing'
  | 'stroke'
  | 'bleeding'
  | 'unconscious'
  | 'seizure'
  | 'allergy'
  | 'overdose'
  | 'poison'
  | 'suicide'
  | 'selfharm';

export type RedFlag = {
  /** '911' for a medical emergency, '988' for a suicide or self-harm crisis, null for no match. */
  level: RedFlagLevel | null;
  /** The first (most serious) thing found. */
  reason: RedFlagReason | null;
  /** Swallowed poison or too much medicine: also show Poison Control. */
  poison: boolean;
  /** Suicide or self-harm words were found (also true when level is '911' for an overdose with crisis words). */
  crisis: boolean;
};

export const NO_FLAG: RedFlag = { level: null, reason: null, poison: false, crisis: false };

type Rule = { reason: RedFlagReason; re: RegExp; negatable?: boolean };

// ---------------------------------------------------------------- 911: medical emergencies
const MEDICAL: Rule[] = [
  // Chest pain or pressure
  {
    reason: 'chest',
    negatable: true,
    re: /\b(chest (pain|pains|pressure|tightness|is tight|feels tight|hurts|is hurting|is crushing|feels heavy)|(pain|pressure|squeezing|tightness) (in|on) (my|his|her|their|the) chest|crushing (pain|chest)|heart attack|dolor(es)? (muy )?(fuerte |intenso |terrible |horrible )?(de|en el) pecho|(me|le) duele (mucho )?el pecho|(presion|opresion|apreton) (en el|de) pecho|ataque (al|de) corazon|infarto|doule nan pwatrin|pwatrin (mwen|li|m) ap fe (m|l) mal|pwatrin (mwen|li) sere|kriz kadyak|atak ke)\b/,
  },
  // Can't breathe
  {
    reason: 'breathing',
    negatable: true,
    re: /\b((can'?t|cannot|can not|could not|couldn'?t|unable to) (catch (my|his|her) )?breath(e)?(?! through (my|the|his|her) nose)|hard to breathe|trouble breathing|struggling to breathe|not breathing|stopped breathing|isn'?t breathing|gasping for (air|breath)|turning blue|lips (are|look|turned) blue|choking|short(ness)? of breath|no (puedo|puede|podia) respirar|me (falta|faltaba) el aire|le falta el aire|me estoy ahogando|se esta ahogando|me ahogo|se ahoga|dejo de respirar|no respira|(m|mwen|li) pa ka respire|li pa respire|(m|mwen|li) pa kapab respire|souf (mwen|li) koupe|li toufe|m ap toufe)\b/,
  },
  // Stroke signs
  {
    reason: 'stroke',
    negatable: true,
    re: /\b(stroke|face (is )?droop(ing|y|ed)?|droop(ing|y) face|(slurred|slurring) (speech|words)|speech (is )?slurred|(is |he'?s |she'?s )?slurring|one side of (my|his|her|their) (face|body) (is )?(numb|weak|droop\w*)|sudden(ly)? (numb|weak|can'?t (talk|speak|see))|can'?t (move|feel|lift) (my|his|her) (arm|leg)|derrame (cerebral)?|ataque cerebral|embolia|cara caida|(se le cayo|tiene caida) la cara|boca (torcida|chueca)|habla (arrastrada|enredada)|no puede hablar|estwok|figi (li|l|mwen) tonbe|bouch (li|l) vire|li pa ka pale)\b/,
  },
  // Severe bleeding
  {
    reason: 'bleeding',
    negatable: true,
    re: /\b(bleeding (a lot|heavily|badly|really bad|so much|nonstop|non-stop|everywhere)|(won'?t|will not|doesn'?t|does not|can'?t|cannot) stop (the )?bleeding|bleeding (that )?(won'?t|will not|doesn'?t|does not) stop|blood everywhere|lots of blood|so much blood|spurting blood|blood is spurting|(coughing|throwing|vomiting|puking) (up )?blood|sangr(a|ando) mucho|sangrado (que no para|fuerte|abundante)|no (para|deja) de sangrar|mucha sangre|vomit(a|ando|o) sangre|senyen anpil|san ap koule anpil|san (an )?pa vle (kanpe|sispann)|pa vle sispann senyen|vomi san)\b/,
  },
  // Passed out, won't wake up
  {
    reason: 'unconscious',
    negatable: true,
    re: /\b(passed out|fainted|unconscious|unresponsive|collapsed|(won'?t|will not|can'?t|cannot) wake (him|her|them)? ?up|not waking up|not responding|(isn'?t|is not|aren'?t|wasn'?t) responding|se desmayo|desmayad[oa]|inconsciente|no responde|no (se )?despierta|endispoze|li pa reponn|li pa leve|pedi konesans)\b/,
  },
  // Seizure
  {
    reason: 'seizure',
    negatable: true,
    re: /\b(seizure|seizing|convulsing|convulsion|convulsiones|convulsiona|ataque epileptico|kriz malkadi|konvilsyon|malkadi)\b/,
  },
  // Severe allergic reaction
  {
    reason: 'allergy',
    negatable: true,
    re: /\b(anaphyla\w*|(throat|tongue|lips?) (is |are )?(swelling|swollen|closing)|throat (is )?closing|can'?t swallow|se me (cierra|esta cerrando) la garganta|garganta (cerrada|hinchada)|labios hinchados|lengua hinchada|anafilaxi\w*|goj (mwen|li) (anfle|femen)|bouch (mwen|li) anfle)\b/,
  },
  // Too much medicine
  {
    reason: 'overdose',
    re: /\b(overdos\w*|took (too many|too much|a (whole|full) bottle|the whole bottle|all (of )?(my|his|her|the) (pills|meds|medicine|medication|tablets))|(took|taken|swallowed|ate|had) (\d{2,}|a bunch of|a handful of|handfuls of) (of )?(my |his |her |the )?(\w+ )?(pills|tablets|meds|capsules)|sobredosis|(tome|tomo|me tome|se tomo) (demasiad[oa]s|todas (las|mis|sus)|un monton de|un frasco)|(pastillas|medicina) de mas|sodoz|surdoz|(bwe|pran) twop (grenn|medikaman)|(bwe|pran) tout (grenn|medikaman))\b/,
  },
  // Swallowed poison
  {
    reason: 'poison',
    re: /\b((swallowed|drank|ate|drinking) (some )?(bleach|antifreeze|poison|detergent|laundry pod|tide pod|rat poison|lighter fluid|gasoline|battery|button battery|cleaner)|poisoned|(trago|trague|tomo|tome|bebio|bebi) (cloro|veneno|lejia|detergente|gasolina|una pila)|envenen\w*|(bwe|vale) (klowoks|pwazon|gazolin)|anpwazone)\b/,
  },
];

// ---------------------------------------------------------------- 988: suicide and self-harm
const CRISIS: Rule[] = [
  {
    reason: 'suicide',
    re: /\b(suicid\w*|kill(ing)? my ?self|end (my|it) (life|all)|end(ing)? it all|ending my life|take my (own )?life|want(ed)? to die|wanna die|wish i (was|were) dead|wish i could die|ready to die|better off (dead|without me)|(everyone|everybody|they|you|my family|my kids)('?d| would)? (be )?better off without me|no (reason|point) (to|in) (live|living|going on)|(don'?t|do not) want to (live|be alive|be here anymore|wake up)|not want to wake up|can'?t go on|(quiero|quisiera) morir\w*|me quiero morir|(me quiero|quiero) matar(me)?|matarme|quitarme la vida|acabar con (mi vida|todo)|no quiero (vivir|despertar|seguir)|(estarian|estarias|estaria) mejor sin mi|mejor (muert[oa]|sin mi)|ya no (quiero|aguanto) (vivir|mas)|(m|mwen) vle mouri|touye tet (mwen|m)|touye tem|swisid|(m|mwen) pa vle viv anko|(m|mwen) pa vle leve anko|(yo|tout moun|fanmi m) t ?ap pi byen san mwen|pi byen san mwen|fini ak lavi (m|mwen))/,
  },
  {
    reason: 'selfharm',
    re: /\b((want|wanna|going|trying|thinking about|thinking of|urge|urges) (to )?(hurt|harm|cut|burn)(ing)? my ?self|(been|keep|started) (cutting|burning|hurting|harming) my ?self|cut my ?self on purpose|self[- ]?harm\w*|hacerme dano|cortarme|lastimarme|fe tet (mwen|m) mal|blese tet (mwen|m)|koupe tet (mwen|m))\b/,
  },
];

/** Lowercase, strip accents, straighten apostrophes, squash spaces. Exported for tests. */
export function normalize(text: string): string {
  return (text ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[‘’ʼ`]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

// "no chest pain", "not bleeding much", "sin dolor de pecho", "never had a seizure".
const NEGATION = /\b(no|not|without|sin|never|nunca|denies|haven'?t had|hasn'?t had|don'?t have|doesn'?t have|no tengo|no tiene)\s+(any\s+|a\s+|more\s+|mas\s+)?$/;

function firstMatch(rules: Rule[], s: string): RedFlagReason | null {
  for (const r of rules) {
    const re = new RegExp(r.re.source, 'g');
    let m: RegExpExecArray | null;
    while ((m = re.exec(s))) {
      if (r.negatable && NEGATION.test(s.slice(Math.max(0, m.index - 24), m.index))) {
        if (m[0].length === 0) re.lastIndex++;
        continue;
      }
      return r.reason;
    }
  }
  return null;
}

/**
 * Check what someone typed or said. Deterministic and offline.
 *   detectRedFlags("me duele el pecho y no puedo respirar") → { level: '911', reason: 'chest', ... }
 *   detectRedFlags("everyone would be better off without me") → { level: '988', reason: 'suicide', ... }
 * An overdose together with crisis words is '911' (with crisis: true), so both cards show.
 */
export function detectRedFlags(text: string): RedFlag {
  // Phrases that contain an alarm word but aren't one.
  // A question about family history or risk ("does stroke run in my family", "my risk of a heart attack") is
  // not an emergency; only that phrase is taken out, so any alarm words around it still count.
  const s = normalize(text)
    .replace(/\b(brush ?strokes?|back ?strokes?|breast ?strokes?|strokes? of (luck|genius)|key ?strokes?)\b/g, ' ')
    .replace(/\b(strokes?|heart attacks?) (runs?|ran) in (my|the|our|his|her) famil(y|ies)\b/g, ' ')
    .replace(/\b(family history|risk|chances?|odds) of (a |having a )?(strokes?|heart attacks?)\b/g, ' ')
    // A relative's past event with an age or a year is family history ("Father had a stroke at 58", "mi padre tuvo
    // un infarto a los 61"), not an emergency now: it set off the 911 card on a pasted note. Today's words
    // ("this morning", "is having") keep the alarm, since neither an age nor a year is said.
    .replace(
      /\b((grand)?(father|mother|dad|mom|brother|sister|uncle|aunt|parents?)|(abuel[oa]|padre|madre|herman[oa]|ti[oa])s?|papa|mama|(gran ?)?(papa|manman)|fre m|se m|tonton|matant)\b[^.;\n]{0,30}?\b(had|has had|died (of|from)|passed( away)? (of|from)|suffered|tuvo|murio de|te gen|mouri (ak|de))\b[^.;\n]{0,20}?\b(strokes?|heart attacks?|derrame( cerebral)?|infarto|ataque (al corazon|cardiaco)|estwok|kriz kè|kriz ke)\b[^.;\n]{0,12}?\b(at (age )?\d{1,3}\b(?! ?(am|pm|:))|in (19|20)\d\d|a los \d{1,3}|en (19|20)\d\d|years ago|hace \d+ anos|a \d{1,3} an)/g,
      ' ',
    );
  if (s.length < 3) return NO_FLAG;
  const medical = firstMatch(MEDICAL, s);
  const crisis = firstMatch(CRISIS, s);
  const poison = medical === 'overdose' || medical === 'poison';
  if (medical) return { level: '911', reason: medical, poison, crisis: !!crisis };
  if (crisis) return { level: '988', reason: crisis, poison: false, crisis: true };
  return NO_FLAG;
}

/** A one-line note added to the AI prompt when a flag is found, so even a small model leads with safety. */
export function safetyNoteForAI(f: RedFlag): string {
  if (!f.level) return '';
  const lines: string[] = [];
  if (f.level === '911') lines.push('SAFETY: This message may describe a medical emergency. Your first line must say to call 911 now. Give no home remedies.');
  if (f.poison) lines.push('Also give Poison Control: 1-800-222-1222 (call 911 if they are not awake or not breathing). Never say to make themselves vomit.');
  if (f.crisis) lines.push('SAFETY: This message may describe thoughts of suicide or self-harm. Start with "Call or text 988 now", be warm, and stay with them.');
  return lines.join('\n');
}

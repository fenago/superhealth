/**
 * One result format for every reader (graph-core.md 0b, "Readers that check each other").
 *
 * A reader turns a source (a PDF's text, the text the phone read off a photo, a pasted note, a pill
 * bottle label) into items. Two readers read the same source: the rules (no AI, exact, instant) and the
 * AI (finds more, can misread or invent). Every item says what it is, where in the source it came from
 * and who found it, so code can check the AI against the words actually there (ground.ts) and against
 * the rules (crosscheck.ts). Pure types; synthetic examples only.
 */

export type ReaderKind = 'lab' | 'vital' | 'med' | 'allergy' | 'condition' | 'vaccine' | 'procedure' | 'none' | 'bottle' | 'other';

/** Who found an item: the rules, the AI, or both (they agree). */
export type ReaderBy = 'rules' | 'ai' | 'both';

/**
 * What to do with an item:
 * - ok: found by the rules (and, if the AI ran, the AI agreed or had nothing to say)
 * - suggested: only the AI found it, and its words are on the source: offer it, switched on, to confirm ("possibly missed")
 * - review: the two readers disagree on a value: the rules' value is kept, the AI's is shown next to it
 */
export type ReaderStatus = 'ok' | 'suggested' | 'review';

/** Where an item's words are in the source text: character offsets [start, end) and the 1-based line. */
export type Where = { start: number; end: number; line: number; page?: number };

export type ReaderItem = {
  kind: ReaderKind;
  /** Test, medicine, allergy… as the source writes it. */
  name: string;
  /** Everything else, as strings exactly as read ('' = not given): value, unit, range, flag, date, strength… */
  fields: Record<string, string>;
  /** The exact words of the source it came from ('' when they could not be found). */
  quote: string;
  where?: Where;
  /** 0..1: both readers agree ≈ 0.95, rules alone ≈ 0.85, AI alone ≈ 0.6, a disagreement 0.5. */
  confidence: number;
  by: ReaderBy;
  status?: ReaderStatus;
  /** On a disagreement: the AI's reading of each field that differs (the rules' value stays in `fields`). */
  ai?: Record<string, string>;
  /** Fields the rules left empty that the AI filled, each checked against the source. */
  filled?: string[];
  /** The caller's own id for the item (a review row's id, a found item's key), carried through. */
  ref?: string;
  /** For an item both readers found: the AI item's own id. */
  pairRef?: string;
};

/** An AI item that failed the grounding check: its words or its value are not on the source. */
export type Dropped = { item: ReaderItem; reason: 'no-quote' | 'no-value' | 'no-name' | 'bad-field' };

export type CrossCounts = {
  /** Both readers found it with the same values. */
  agree: number;
  /** Only the rules found it (kept). */
  rulesOnly: number;
  /** Only the AI found it and its words are on the source (offered as a suggestion). */
  aiOnly: number;
  /** Both found it, a value differs (rules value kept, flagged for review). */
  disagree: number;
  /** AI items dropped by the grounding check (likely made up or misread). */
  hallucinated: number;
  /** AI field values dropped because they are not on the source (the item itself was kept). */
  fieldsDropped: number;
};

export type CrossResult = { items: ReaderItem[]; dropped: Dropped[]; counts: CrossCounts };

/** How the AI is asked: the app passes runAI, the bench a model on the Mac. Same prompt either way. */
export type AskAI = (system: string, user: string, signal?: AbortSignal) => Promise<string>;

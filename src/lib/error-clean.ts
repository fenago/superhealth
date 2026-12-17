/**
 * Takes anything personal out of an error before it can leave the phone (lib/error-report.ts).
 *
 * An error's text can quote what it choked on: a medicine name, a lab result, a doctor's name. So this works from a
 * list of words that are allowed, not a list of words to hide: only everyday programming words and code names
 * (likeThis or like_this) stay, and everything else becomes •. A word nobody thought of is hidden, never sent.
 * Pure, so scripts/error-clean-selftest.ts checks it with bun.
 */
const WORDS = new Set(
  `a an and any are as at be before been but by call called cannot can't cant could couldn't did didn't do does doesn't for from get got had has have if in inside into is isn't it its itself more most must no non none not null of off on one only onto or out outside over set so than that the then there this to too twice under undefined until up use used using very was wasn't were what when where which while will with within without won't yet
  aborted abort access action active add after again allocate allocated already app application argument arguments array assert assertion async attempt attempted available await
  background bad bigint binding blob body boolean bridge buffer bug bundle busy bytes cache callback camera cancel canceled cancelled cast catch certificate changed character check child children class client close closed code column command commit component config connect connected connection constraint constructor content context convert copy corrupt crash create created current cyclic
  data database date decode default define defined delete denied deprecated destroyed device different directory disk dispatch domain download duplicate
  element empty encode encoding end engine enough entry enum error errors evaluating event exceeded exception execute exist existing exists exit expected expired export extra
  failed failure fatal feature fetch field file filename finish finished float folder foreign format found frame full function generic granted handle handler header hook host http https
  id identifier ignored illegal image implemented import incomplete incorrect index infinite initialize initialized input insert instance integer internal interrupted invalid invariant iterable iterator
  json key keyboard kind language large launch layout length limit line load loaded loading locale location lock locked long loop
  main malformed map match maximum memory message method microphone minimum missing mode model module mount mounted multiple mutex
  name native navigate navigation network new nil number object offline offset old open opened operation option options order
  package page parameter parameters parent parse parser parsing path pending permission pointer port position present previous primary process promise prop property prototype provided provider
  query queue range reached react read reading ready receive received record recursive reference referenced refused register registered reject rejected rejection release reload remote remove removed render rendered rendering request required reset resolve resource response restart result return returned returning root route row run running runtime
  save schema screen script select server service session settings setstate signal size socket source space sql sqlite stack start started startup state statement status step stopped storage store stream string strict subscribe such suspended symbol sync syntax system
  table target task tensor thread throw thrown time timed timeout timer token transaction tree tried trying tuple type types typeerror unable unavailable undefined unexpected unhandled unique unknown unmounted unrecognized unsupported update updates upload url valid value values variable version view violated wait warning write writing wrong xml zero
  android ios expo hermes gemma litert healthkit native swift kotlin java javascript aborterror rangeerror referenceerror syntaxerror`
    .split(/\s+/)
    .filter(Boolean),
);

/** Code names: camelCase starting small, or snake_case / SNAKE_CASE. Nobody's name or medicine is written like that. */
const CODE = /^(?:[a-z$_][a-z0-9$]*[A-Z][\w$]*|[a-z$]+(?:_[a-z0-9$]+)+|[A-Z]+(?:_[A-Z0-9]+)+)$/;
/** A number stays only right after one of these, where it can't be a reading: "status 404", "code 5". */
const NUMBER_AFTER = /^(?:code|status|errno)$/i;
const HIDDEN = '•';

/** An error message with only allowed words left. */
export function cleanMessage(text: unknown, max = 240): string {
  const raw = typeof text === 'string' ? text : '';
  const out: string[] = [];
  let last = '';
  // Words, numbers and single signs, one by one. Addresses and emails fall apart into words that aren't allowed.
  for (const m of raw.slice(0, 2000).matchAll(/[\p{L}$_][\p{L}\p{M}\p{N}$_]*(?:['’][\p{L}]+)?|\p{N}+|[^\s\p{L}\p{N}]/gu)) {
    const w = m[0];
    let keep: string;
    if (/^\p{N}+$/u.test(w)) keep = NUMBER_AFTER.test(last) && w.length <= 4 ? w : HIDDEN;
    else if (/^[\p{L}$_]/u.test(w)) keep = WORDS.has(w.toLowerCase().replace('’', "'")) || CODE.test(w) ? w : HIDDEN;
    else keep = /[()[\]{}.,:;=<>/]/.test(w) ? w : '';
    if (/[\p{L}\p{N}]/u.test(w)) last = w;
    if (!keep || (keep === HIDDEN && out[out.length - 1] === HIDDEN)) continue;
    out.push(keep);
  }
  return out
    .join(' ')
    .replace(/ ([).,:;\]}])/g, '$1')
    .replace(/([([{]) /g, '$1')
    .replace(/(?:•[.,:;/]* ?){2,}/g, '• ')
    .trim()
    .slice(0, max);
}

/** Only the lines that say where in the code it happened: "at loadLabs (main.jsbundle:1:2345)". The message is dropped. */
export function cleanStack(stack: unknown, max = 25): string {
  if (typeof stack !== 'string') return '';
  const out: string[] = [];
  for (const line of stack.split('\n')) {
    const m = /^\s*at (?:([\w$.<>[\] ]{1,80}?) )?\(?(?:address at )?(?:[^()]*\/)?([\w.-]{1,60}?)(?:\?[^():]*)?:(\d+):(\d+)\)?\s*$/.exec(line);
    // A made-up "at ..." line inside a message has no file with an ending.
    if (!m || !/\.(?:jsbundle|bundle|hbc|js|jsx|ts|tsx)$/.test(m[2])) continue;
    out.push(`    at ${m[1] ?? '<anonymous>'} (${m[2]}:${m[3]}:${m[4]})`);
    if (out.length >= max) break;
  }
  return out.join('\n');
}

export type CleanError = { name: string; message: string; stack: string };

/** Any thrown thing, cleaned. */
export function cleanError(e: unknown): CleanError {
  const x = (e && typeof e === 'object' ? e : {}) as { name?: unknown; message?: unknown; stack?: unknown; code?: unknown };
  const name = typeof x.name === 'string' && /^[A-Za-z]{1,40}(?:Error|Exception)$|^Error$/.test(x.name) ? x.name : 'Error';
  const code = typeof x.code === 'string' && /^[A-Z][A-Z0-9_]{2,40}$/.test(x.code) ? `[${x.code}] ` : '';
  return { name, message: code + (cleanMessage(x.message ?? (typeof e === 'string' ? e : '')) || 'no message'), stack: cleanStack(x.stack) };
}

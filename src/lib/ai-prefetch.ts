/**
 * Sensor data fetched by code before Gemma on the phone answers. When Gemma asks for a sensor itself,
 * it writes the request, waits, then reads everything again before the real answer: about twice the
 * wait. For questions whose words clearly need one (sleep, steps, weather…), the app checks first and
 * hands the result over with the question: the same data, in one pass. Gemma can still ask for more.
 * Only tools without arguments; nothing here leaves the phone.
 */
const RULES: { re: RegExp; tools: string[] }[] = [
  { re: /\bsteps?\b|\bwalk(ed|ing)?\b|\bpasos\b|\bcaminad?o\b|\bmache\b/i, tools: ['get_steps'] },
  {
    re: /\bsleep|\bslept|heart ?rate|\bpulse\b|blood pressure|\bbp\b|\bweigh|blood sugar|glucose|oxygen|apple health|health connect|\bsue[nñ]o\b|presi[oó]n|\bpeso\b|az[uú]car/i,
    tools: ['get_health_data', 'get_health_trends'],
  },
  { re: /weather|outside|\bpollen\b|air quality|\bheat\b|\bclima\b|\btiempo\b|\btan an\b/i, tools: ['get_weather'] },
  { re: /readings? (i|I) (saved|logged)|my readings|mis lecturas/i, tools: ['get_saved_readings'] },
  { re: /\breminders?\b|\brecordatorios?\b/i, tools: ['get_reminders'] },
];

/** The tools a question clearly needs, by its words (at most 3). */
export function prefetchTools(question: string): string[] {
  const out: string[] = [];
  for (const r of RULES) if (r.re.test(question)) for (const t of r.tools) if (!out.includes(t)) out.push(t);
  return out.slice(0, 3);
}

/** Run them and return one text block for the prompt ('' when none fit or all failed). */
export async function prefetch(
  question: string,
  run: (name: string) => Promise<unknown>,
  onTool?: (name: string) => void,
): Promise<string> {
  const names = prefetchTools(question);
  if (!names.length) return '';
  const results = await Promise.all(
    names.map(async (n) => {
      onTool?.(n);
      const r = await run(n).catch(() => null);
      if (!r || (typeof r === 'object' && 'error' in (r as object))) return '';
      return `- ${n}: ${JSON.stringify(r).slice(0, 1500)}`;
    }),
  );
  const lines = results.filter(Boolean);
  return lines.length ? `Already checked on the phone for this question (use it; no need to call these again):\n${lines.join('\n')}` : '';
}

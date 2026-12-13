/**
 * Export the English catalog for translators, and list what each language is missing (top-ups after merges).
 * Run with bun (PATH=/opt/homebrew/opt/node@22/bin:$PATH):
 *
 *   bun scripts/i18n-export.ts                         all English lines as flat JSON {"area.key": "text"} (stdout)
 *   bun scripts/i18n-export.ts --out en.json           …written to a file
 *   bun scripts/i18n-export.ts --missing               count of missing keys for every shipped language
 *   bun scripts/i18n-export.ts --missing vi            the English lines Vietnamese is missing (JSON, ready to translate)
 *   bun scripts/i18n-export.ts --missing vi --out f    …written to a file
 *   bun scripts/i18n-export.ts --data lab-catalog      English words of a data file as {"<id>.<field>": "text"} (src/data/words)
 *
 * "Missing" = no text in the area file's es/ht object or in src/i18n/locales/<lang>.json (machine translations don't count).
 * Translators return the same flat shape; merge it into src/i18n/locales/<lang>.json.
 */
import { englishCatalog, shippedCatalog } from "@/i18n";
import { LAB_TESTS } from "@/data/lab-catalog";
import { LANGUAGES } from "@/lib/languages";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { writeFileSync } = require("node:fs") as {
  writeFileSync: (f: string, s: string) => void;
};
const argv: string[] = (
  globalThis as unknown as { process: { argv: string[] } }
).process.argv.slice(2);
const opt = (name: string) => {
  const i = argv.indexOf(name);
  return i >= 0
    ? argv[i + 1] && !argv[i + 1].startsWith("--")
      ? argv[i + 1]
      : ""
    : null;
};
const out = (data: unknown) => {
  const text = JSON.stringify(data, null, 2) + "\n";
  const file = opt("--out");
  if (file) {
    writeFileSync(file, text);
    console.error(
      `Wrote ${file} (${Object.keys(data as object).length} lines)`,
    );
  } else console.log(text);
};

const en = englishCatalog();
const missing = opt("--missing");
const data = opt("--data");

if (data) {
  if (data !== "lab-catalog")
    throw new Error(
      "Only --data lab-catalog is wired so far (see src/data/words/index.ts).",
    );
  const words: Record<string, string> = {};
  for (const t of LAB_TESTS)
    for (const f of ["whatIs", "ifHigh", "ifLow"] as const)
      if (t[f]) words[`${t.id}.${f}`] = t[f];
  out(words);
} else if (missing === "") {
  console.log(`${Object.keys(en).length} English keys.\n`);
  for (const l of LANGUAGES.filter((x) => x.shipped && x.code !== "en")) {
    const have = shippedCatalog(l.code);
    const gone = Object.keys(en).filter((k) => !have[k]);
    console.log(
      `${l.code.padEnd(8)} ${String(gone.length).padStart(5)} missing  ${gone.filter((k) => k.startsWith("safety.")).length} safety`,
    );
  }
} else if (missing) {
  const have = shippedCatalog(missing);
  const lines: Record<string, string> = {};
  for (const k of Object.keys(en)) if (!have[k]) lines[k] = en[k];
  out(lines);
} else out(en);

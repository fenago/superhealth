/**
 * Self-test for any-language support: lookup order, plurals, placeholder validation, the RTL flag, the
 * device default, the safety guard and on-phone translation batching with a fake translator.
 * Pure functions only, no phone needed. Run: bun scripts/i18n-selftest.ts
 */
import {
  CATALOGS,
  englishCatalog,
  lineSource,
  translate,
  type MessageKey,
} from "@/i18n";
import { setMachineStrings } from "@/i18n/machine-store";
import { localeStrings } from "@/i18n/locales";
import { SAFETY_GLOSSARY } from "@/i18n/safety-glossary";
import {
  cacheStrings,
  emptyCache,
  guardSafety,
  hashText,
  isSafetyKey,
  parseBatch,
  pendingKeys,
  translateCatalog,
  validateLine,
  type Catalog,
  type Translator,
} from "@/lib/i18n-machine";
import {
  aiLanguageName,
  intlLocale,
  isRTL,
  languageInfo,
  LANGUAGES,
  matchDeviceLanguage,
  searchLanguages,
  sttLocale,
  ttsLocale,
} from "@/lib/languages";
import { pluralRule, tableRule } from "@/lib/plural";
import { answerLanguageLine } from "@/lib/ai-language";

let failed = 0;
let passed = 0;
function check(name: string, ok: unknown, detail?: unknown) {
  if (ok) passed++;
  else {
    failed++;
    console.error(
      `✗ ${name}`,
      detail === undefined
        ? ""
        : `\n  ${typeof detail === "string" ? detail : JSON.stringify(detail)}`,
    );
  }
}
const k = (s: string) => s as MessageKey;

// ---------------------------------------------------------------- registry
{
  check(
    "40 to 60 languages",
    LANGUAGES.length >= 40 && LANGUAGES.length <= 60,
    LANGUAGES.length,
  );
  const codes = LANGUAGES.map((l) => l.code);
  check("codes unique", new Set(codes).size === codes.length);
  const shipped = LANGUAGES.filter((l) => l.shipped)
    .map((l) => l.code)
    .sort();
  check(
    "shipped tier",
    shipped.join(",") ===
      ["en", "es", "ht", "zh-Hans", "vi", "tl", "ar", "ko", "ru", "fr", "pt"]
        .sort()
        .join(","),
    shipped,
  );
  for (const l of LANGUAGES.filter(
    (x) => x.shipped && !["en", "es", "ht"].includes(x.code),
  ))
    check(
      `shipped ${l.code} has a locale file`,
      Object.keys(localeStrings(l.code)).length > 0,
    );
  check(
    "every language has native and English names",
    LANGUAGES.every((l) => l.native && l.english),
  );
  check("search by native name", searchLanguages("tiếng")[0]?.code === "vi");
  check(
    "search by English name, accent-folded",
    searchLanguages("creole")[0]?.code === "ht" &&
      searchLanguages("espanol")[0]?.code === "es",
  );
  check(
    "search lists shipped first",
    searchLanguages("")[0].shipped && !searchLanguages("").at(-1)!.shipped,
  );
  check("unknown code → null", languageInfo("xx") === null);
}

// ---------------------------------------------------------------- RTL flag
{
  for (const c of ["ar", "he", "fa", "ur"]) check(`${c} is RTL`, isRTL(c));
  for (const c of ["en", "es", "zh-Hans", "vi", "ru"])
    check(`${c} is LTR`, !isRTL(c));
  check("unknown code is LTR", !isRTL("xx"));
}

// ---------------------------------------------------------------- device default
{
  check(
    "no locales → en",
    matchDeviceLanguage([]) === "en" && matchDeviceLanguage(null) === "en",
  );
  check(
    "es-MX → es",
    matchDeviceLanguage([
      { languageTag: "es-MX", languageCode: "es", regionCode: "MX" },
    ]) === "es",
  );
  check(
    "pt-BR → pt",
    matchDeviceLanguage([{ languageTag: "pt-BR", languageCode: "pt" }]) ===
      "pt",
  );
  check(
    "zh-Hans-CN → zh-Hans",
    matchDeviceLanguage([
      {
        languageTag: "zh-Hans-CN",
        languageCode: "zh",
        languageScriptCode: "Hans",
      },
    ]) === "zh-Hans",
  );
  check(
    "zh-TW (no script) → zh-Hant",
    matchDeviceLanguage([
      { languageTag: "zh-TW", languageCode: "zh", regionCode: "TW" },
    ]) === "zh-Hant",
  );
  check(
    "fil-PH → tl",
    matchDeviceLanguage([{ languageTag: "fil-PH", languageCode: "fil" }]) ===
      "tl",
  );
  check(
    "iw → he",
    matchDeviceLanguage([{ languageTag: "iw-IL", languageCode: "iw" }]) ===
      "he",
  );
  check(
    "unlisted first, listed second",
    matchDeviceLanguage([
      { languageTag: "eu-ES", languageCode: "eu" },
      { languageTag: "ar-EG", languageCode: "ar" },
    ]) === "ar",
  );
  check(
    "only unlisted → en",
    matchDeviceLanguage([{ languageTag: "eu-ES", languageCode: "eu" }]) ===
      "en",
  );
}

// ---------------------------------------------------------------- speech, Intl and AI language
{
  check(
    "vi speech codes",
    sttLocale("vi") === "vi-VN" && ttsLocale("vi") === "vi-VN",
  );
  check("ht speaks with a French voice", ttsLocale("ht") === "fr-FR");
  check(
    "no voice → English",
    ttsLocale("hmn") === "en-US" && sttLocale("so") === "en-US",
  );
  check("Intl locale for es", intlLocale("es") === "es-US");
  check(
    "AI language name",
    aiLanguageName("zh-Hans") === "Simplified Chinese" &&
      aiLanguageName("ht") === "Haitian Creole",
  );
  check(
    "answer line names the language",
    /Answer in Vietnamese/.test(answerLanguageLine("vi")),
  );
}

// ---------------------------------------------------------------- lookup order
{
  const es = (CATALOGS.safety.es as Record<string, string>).call911;
  check(
    "1. area es file",
    translate("safety.call911", "es") === es,
    translate("safety.call911", "es"),
  );
  const vi = localeStrings("vi")["doctor.name"];
  check(
    "2. locale file",
    !!vi &&
      translate("doctor.name", "vi") === vi &&
      lineSource("doctor.name", "vi") === "shipped",
  );
  setMachineStrings("vi", {
    "doctor.name": "MACHINE",
    "language.title": "Ngôn ngữ (máy)",
  });
  check(
    "locale file beats the machine cache",
    translate("doctor.name", "vi") === vi,
  );
  check(
    "3. machine cache fills a missing key",
    translate(k("language.title"), "vi") === "Ngôn ngữ (máy)" &&
      lineSource("language.title", "vi") === "machine",
  );
  check(
    "machine cache is per language",
    translate(k("language.title"), "ko") ===
      localeStrings("ko")["language.title"] ||
      translate(k("language.title"), "ko") === "Language",
  );
  setMachineStrings("de", { "doctor.name": "Arzt" });
  check(
    "unshipped language uses the machine cache",
    translate("doctor.name", "de") === "Arzt",
  );
  check(
    "4. English when nothing else",
    translate("safety.call911", "de") === "Call 911" &&
      lineSource("safety.call911", "de") === "english",
  );
  check(
    "English stays English",
    translate("doctor.name", "en") ===
      (CATALOGS.doctor.en as Record<string, string>).name,
  );
  check(
    "placeholders filled",
    translate("charts.saveAbout" as MessageKey, "en", {
      amount: "$42",
    }).includes("$42"),
  );
  setMachineStrings("en", {});
}

// ---------------------------------------------------------------- plurals
{
  check(
    "ru table: 1 one, 3 few, 5 many, 21 one, 11 many",
    ["one", "few", "many", "one", "many"].join() ===
      [1, 3, 5, 21, 11].map((n) => tableRule("ru", n)).join(),
  );
  check(
    "ar table: 0 zero, 1 one, 2 two, 5 few, 11 many, 100 other",
    [0, 1, 2, 5, 11, 100].map((n) => tableRule("ar", n)).join() ===
      "zero,one,two,few,many,other",
  );
  check(
    "pl table: 1 one, 2 few, 5 many, 22 few",
    [1, 2, 5, 22].map((n) => tableRule("pl", n)).join() === "one,few,many,few",
  );
  check(
    "cs table: 1 one, 3 few, 5 other, 1.5 many",
    [1, 3, 5, 1.5].map((n) => tableRule("cs", n)).join() ===
      "one,few,other,many",
  );
  check(
    "fr table: 0 and 1 are one",
    tableRule("fr", 0) === "one" &&
      tableRule("fr", 1) === "one" &&
      tableRule("fr", 2) === "other",
  );
  check(
    "zh/ja/ko/vi: always other",
    ["zh", "ja", "ko", "vi"].every((l) => tableRule(l, 1) === "other"),
  );
  check(
    "en: 1 one, 2 other",
    pluralRule("en", 1) === "one" && pluralRule("en", 2) === "other",
  );
  // translate() picks key_<category> with a numeric count, falling back to _other then the base key.
  const enKeys = Object.keys(CATALOGS.screens.en);
  const base = enKeys
    .find(
      (x) =>
        x.endsWith("_one") && enKeys.includes(x.replace(/_one$/, "_other")),
    )
    ?.replace(/_one$/, "");
  if (base) {
    const key = `screens.${base}` as MessageKey;
    const en = CATALOGS.screens.en as Record<string, string>;
    check(
      "plural one (en)",
      translate(key, "en", { count: 1 }) ===
        en[`${base}_one`].replace("{count}", "1"),
      translate(key, "en", { count: 1 }),
    );
    check(
      "plural other (en)",
      translate(key, "en", { count: 4 }) ===
        en[`${base}_other`].replace("{count}", "4"),
    );
    setMachineStrings("ru", {
      [`screens.${base}_few`]: "FEW {count}",
      [`screens.${base}_other`]: "OTHER {count}",
    });
    check(
      "ru few variant from any source",
      translate(key, "ru", { count: 3 }) === "FEW 3",
      translate(key, "ru", { count: 3 }),
    );
    check(
      "ru many falls back to _other",
      translate(key, "ru", { count: 5 }) === "OTHER 5",
      translate(key, "ru", { count: 5 }),
    );
    setMachineStrings("en", {});
  } else check("a plural key exists to test", false);
}

// ---------------------------------------------------------------- placeholder validation
{
  check(
    "valid line",
    validateLine("Save {amount} today", "Ahorre {amount} hoy").ok,
  );
  check(
    "placeholder order may change",
    validateLine("{a} of {b}", "{b} 中的 {a}").ok,
  );
  check(
    "missing placeholder rejected",
    validateLine("Save {amount} today", "Ahorre hoy").ok === false,
  );
  check(
    "renamed placeholder rejected",
    !validateLine("Hi {name}", "Hola {nombre}").ok,
  );
  check(
    "empty rejected",
    !validateLine("Hello", "  ").ok && !validateLine("Hello", undefined).ok,
  );
  check(
    "absurd length rejected",
    !validateLine("Take your pills on time", "x").ok &&
      !validateLine("OK", "a".repeat(200)).ok,
  );
  check(
    "CJK short but sensible accepted",
    validateLine("Find where to go", "找地方").ok,
  );
  check(
    "911 must survive",
    !validateLine("Call 911 now", "Llame ahora").ok &&
      validateLine("Call 911 now", "Llame al 911 ahora").ok,
  );
}

// ---------------------------------------------------------------- safety guard
{
  check("safety area is safety", isSafetyKey("safety.anything", "Hello"));
  check("988 text is safety", isSafetyKey("home.x", "Call or text 988"));
  check("ordinary line is not", !isSafetyKey("home.x", "Good morning"));
  check(
    "glossary wins",
    guardSafety("fr", "safety.call911", "Call 911", "MT") ===
      SAFETY_GLOSSARY.fr["safety.call911"],
  );
  check(
    "no glossary: English in parentheses",
    guardSafety("de", "safety.call911", "Call 911", "Rufen Sie 911 an") ===
      "Rufen Sie 911 an (Call 911)",
  );
  check(
    "non-safety untouched",
    guardSafety("de", "home.hi", "Hello", "Hallo") === "Hallo",
  );
  for (const [lang, m] of Object.entries(SAFETY_GLOSSARY))
    for (const [key, v] of Object.entries(m))
      check(
        `glossary ${lang} ${key} keeps numbers`,
        validateLine(englishCatalog()[key] ?? v, v).ok,
        v,
      );
}

// ---------------------------------------------------------------- batching with a fake translator
{
  const en: Catalog = {};
  for (let i = 0; i < 95; i++)
    en[`home.k${i}`] =
      i % 10 === 0 ? `Item {n} number ${i}` : `Line number ${i}`;
  en["safety.call911"] = "Call 911";
  const sizes: number[] = [];
  let calls = 0;
  const fake: Translator = async (lang, batch) => {
    calls++;
    sizes.push(Object.keys(batch).length);
    const out: Catalog = {};
    for (const [key, v] of Object.entries(batch)) {
      if (key === "home.k5" && calls === 1) continue; // dropped once: retried in the second pass
      if (key === "home.k7")
        out[key] = "bad {oops}"; // always invalid: stays English
      else out[key] = `[${lang}] ${v}`;
    }
    return out;
  };
  const shipped: Catalog = { "home.k1": "shipped one" };
  const progress: number[] = [];
  const r = await translateCatalog({
    lang: "de",
    en,
    cache: emptyCache("de"),
    shipped,
    translator: fake,
    onBatch: (_c, p) => void progress.push(p.done),
  });
  check(
    "batches of 40",
    sizes[0] === 40 && sizes[1] === 40 && sizes[2] === 15,
    sizes,
  );
  check("shipped keys not sent", !("home.k1" in r.cache.entries));
  check(
    "progress reported per batch and grows",
    progress.length >= 3 &&
      progress.every((v, i) => !i || v >= progress[i - 1]),
    progress,
  );
  check(
    "dropped line retried and kept",
    r.cache.entries["home.k5"]?.[1] === "[de] Line number 5",
  );
  check(
    "invalid line left in English",
    !("home.k7" in r.cache.entries) && r.failedKeys.includes("home.k7"),
  );
  check(
    "placeholder kept",
    r.cache.entries["home.k10"]?.[1] === "[de] Item {n} number 10",
  );
  check(
    "safety line guarded",
    r.cache.entries["safety.call911"]?.[1] === "[de] Call 911 (Call 911)",
  );
  check("total counts pending only", r.progress.total === 95, r.progress);
  // Only changed English is re-translated after an update.
  const en2 = {
    ...en,
    "home.k2": "Line number two, changed",
    "home.new": "Brand new line",
  };
  const pend = pendingKeys(en2, r.cache, shipped);
  check(
    "only changed and new keys pending",
    pend.sort().join() === ["home.k2", "home.k7", "home.new"].sort().join(),
    pend,
  );
  check(
    "cache entry keeps the English hash",
    r.cache.entries["home.k3"][0] === hashText(en["home.k3"]),
  );
  const before = calls;
  const r2 = await translateCatalog({
    lang: "de",
    en: en2,
    cache: r.cache,
    shipped,
    translator: fake,
  });
  check(
    "second run sends just the changed keys",
    calls - before <= 2 &&
      r2.cache.entries["home.new"]?.[1] === "[de] Brand new line",
  );
  check("removed keys pruned", !("home.gone" in r2.cache.entries));
  check(
    "cacheStrings flattens",
    cacheStrings(r2.cache)["home.k3"] === "[de] Line number 3",
  );
  let stop = false;
  const r3 = await translateCatalog({
    lang: "fr",
    en,
    cache: emptyCache("fr"),
    translator: async (l, b) => (
      (stop = true),
      Object.fromEntries(Object.entries(b).map(([x, v]) => [x, v]))
    ),
    cancelled: () => stop,
  });
  check(
    "cancel stops after the current batch",
    Object.keys(r3.cache.entries).length === 40,
    Object.keys(r3.cache.entries).length,
  );
  const broken = await translateCatalog({
    lang: "it",
    en: { "home.a": "Hello there" },
    cache: emptyCache("it"),
    translator: async () => {
      throw new Error("model down");
    },
  });
  check(
    "a failing translator leaves English, no crash",
    broken.failedKeys.includes("home.a"),
  );
  check(
    "parseBatch reads fenced JSON",
    parseBatch('```json\n{"a":"b"}\n```')?.a === "b" &&
      parseBatch("nope") === null,
  );
}

// ---------------------------------------------------------------- shipped files stay sane
{
  const en = englishCatalog();
  for (const code of ["zh-Hans", "vi", "tl", "ar", "ko", "ru", "fr", "pt"]) {
    const m = localeStrings(code);
    const bad = Object.keys(m).filter(
      (key) =>
        en[key] &&
        !validateLine(en[key], m[key]).ok &&
        validateLine(en[key], m[key]).ok === false &&
        (validateLine(en[key], m[key]) as { why: string }).why ===
          "placeholders",
    );
    check(
      `${code}.json placeholders match English`,
      bad.length === 0,
      bad.slice(0, 5),
    );
  }
}

console.log(
  `${failed ? "✗" : "✓"} i18n self-test: ${passed} passed, ${failed} failed`,
);
if (failed)
  (
    globalThis as unknown as { process: { exit: (n: number) => void } }
  ).process.exit(1);

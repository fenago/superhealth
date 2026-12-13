# Super Health: words, translation and AI voice (plain-language writer)

Evidence: walkthrough.md, screens 03–07, 14–25, 35–44, 59–63, and code. No app code was edited.
Kreyòl (ht) strings below are drafts. **A native Haitian Creole speaker must check every `ht` string before it ships.** Spanish uses "usted" and should get a quick read from a Latin American Spanish speaker too.

---

## Part 1. Translation coverage (the biggest gap)

### What the code shows

- `src/lib/i18n.tsx` has one table, `UI`, with **15 keys**. Each key has en, es and ht, so **Haitian Creole does exist**, but only for these 15 chrome strings.
- Those keys are used in about **20 places**: tab labels (`app-tabs.tsx`), a few stack titles, the Guide title and search box, "Build my list", and the "Language" heading on More.
- **5 of the 15 keys are never used**: `call911`, `call988`, `emergency`, `browse`, `myList`. The 911 and 988 translations exist, but every 911/988 button in the app is hard-coded English (`need/[id].tsx` lines 48–49, `triage.tsx` 64 and 67, Home "Emergency? Call 911").
- Guide content (`src/data/content.json`): **7 of 22 sections** have es and ht text (`where`, `paying`, `telehealth`, `screen`, `food`, `habits`, `visit`). The rest show "This part is still in English".
- `src/data/form.json` and `build.tsx` translate some "Build my list" labels and placeholders.
- Nothing else is translated: Home, the three doors (`needs.ts`), the hubs, triage, Cheaper medicine, Care near me, onboarding (`first-run.tsx`), the interview, memory, sign-in, the AI gate cards, More, Plus, and all 56 tool screens.

### Size of the job

A pattern scan of `src/` found **about 1,250 English strings in 172 files**. That is a floor: it misses strings that start lowercase, sit in arrays, or are built from template strings. A realistic count is **1,800–2,500 user-facing strings**. AI prompt text (for example `cheaper.tsx` line 50) does not need translating, because the model answers in the person's language.

**Share that goes through i18n today: about 1–2% of on-screen strings.** The guide is the exception at about a third of sections.

Biggest files: `features.ts` (74), `insights.ts` (70), `(home)/_layout.tsx` screen titles (56), `interview.tsx` (43), `build.tsx` (42), `coverage.tsx` (32), `proactive.ts` (31), `more/index.tsx` (26), `emergency.tsx` (26), `first-run.tsx` (23), `visit.tsx` (23), `doctor-report.tsx` (23), `progress.ts` (22), `needs.ts` (19), `triage.tsx` (16).

### Proposed approach

1. **Pick one simple pattern; don't add a library yet.** Keep `useLang()` and add per-screen catalogs: `src/i18n/<screen>.ts` exporting `{ en: {...}, es: {...}, ht: {...} }` objects typed from the `en` object, so a missing key is a type error. Add a `useT(catalog)` hook that returns the right language and falls back to English. Ask the architect to confirm. `expo-localization` is already installed and used in onboarding.
2. **Translate in this order. Each wave is safe to ship alone.**
   - **Wave 0, safety (S, ~40 strings, do first):** every 911, 988, Poison Control and "Go to the ER" string, the 12 triage red flags, the onboarding safety card, the hub intros that start with "If someone can't breathe…". Bilingual clinician review.
   - **Wave 1, the three journeys (M, ~250 strings):** Home, `needs.ts` (doctor, medicine, labs), `need/[id].tsx`, `triage.tsx`, `cheaper.tsx`, `nearby.tsx`, and the feature titles and taglines those screens show.
   - **Wave 2, first run and profile (M, ~200):** `first-run.tsx`, `interview.tsx`, `memory.tsx`, `build.tsx`, `today.tsx`, AI gate cards (`ai-ui.tsx`), sign-in, More.
   - **Wave 3, the rest (L, ~1,500+):** the other tools, `insights.ts`, `proactive.ts` notifications, `features.ts` "what/source" text, and the other 15 guide sections.
3. **Data, not just chrome.** Triage places and problems, `needs.ts`, `features.ts` and the interview option lists are data arrays. Give each item an `es`/`ht` field, or key them into the catalog. Today, interview answers are saved as English labels (for example `'No insurance'`). Store an id and show the label, so a Spanish answer saves the same fact.
4. **Until Wave 1 ships, tell people the truth.** Change the More note (see W-12) and show a small banner on untranslated screens, using the existing `notTranslated` key.
5. **Native review step:** every `ht` string, and every safety string in `es`, gets a native-speaker check before release. Track it with a `reviewed: true` flag per catalog.

Effort: Wave 0 is S, Waves 1–2 are M each, Wave 3 is L. About 2,000 strings × 2 languages works out to roughly 40k–50k words of translation plus review.

---

## Part 2. Findings

### Translation

- Promise: Foundation (safety for Doctor)
  User type: Rosa, Jean, 2 a.m. panic
  Where: `need/[id].tsx` 48–49, `triage.tsx` 11–22 and 59–67, `(home)/index.tsx` "Emergency? Call 911", `first-run.tsx` SAFETY
  Problem: All emergency and crisis text is English only, even in Spanish or Kreyòl mode. The `call911`/`call988`/`emergency` keys are already translated but never used (screen 62).
  Why it matters: A scared Spanish- or Kreyòl-first person can't read the red flags or the "go to the ER" signs.
  Fix: Wave 0 above. Use `t('call911', lang)` and `t('call988', lang)` now. Translate the 12 red flags and "Go to the ER instead if" list (strings below), with bilingual clinician review.
  Severity: Blocker
  Effort: S

- Promise: Doctor, Medicine, Labs
  User type: Rosa, Jean
  Where: All screens; `src/lib/i18n.tsx`
  Problem: About 1–2% of on-screen strings go through i18n. Picking Español changes the tab bar only (screens 59–63).
  Why it matters: The app promises three languages and two of them don't work. That breaks trust on the first screen after the language picker.
  Fix: The catalog plan and Waves 1–3 in Part 1.
  Severity: High
  Effort: L

- Promise: Foundation
  User type: Rosa, Jean
  Where: `first-run.tsx` step 0
  Problem: Onboarding asks for a language first, then shows every following step in English.
  Why it matters: The first promise the app makes is broken one tap later.
  Fix: Translate `first-run.tsx` in Wave 2, or move it into Wave 1. Strings below.
  Severity: High
  Effort: S

- Promise: Foundation
  User type: Rosa, Jean
  Where: `more/index.tsx` line 65
  Problem: "Most guide sections are translated." Only 7 of 22 are, and no screens are.
  Why it matters: It's an honest-sounding claim that isn't true.
  Fix: Current text: "Most guide sections are translated. Your list's results are in English for now." Suggested text: en "Español and Kreyòl are new. Many screens are still in English. We're adding more each update." es "El español es nuevo. Muchas pantallas siguen en inglés. Agregamos más en cada actualización." ht "Kreyòl la nouvo. Anpil paj toujou an angle. N ap ajoute plis chak mizajou."
  Severity: Medium
  Effort: S

- Promise: Foundation
  User type: Rosa, Jean
  Where: `interview.tsx` (no language question); onboarding language picker
  Problem: The interview never asks for a preferred language, and "I prefer Spanish" typed in free text did nothing (walkthrough §8).
  Why it matters: Caregivers like James may run the app in English for a parent who reads Spanish.
  Fix: Add a question: "What language do you want to read in?" with Español / English / Kreyòl tiles that set `setLang` and save a memory fact.
  Severity: Medium
  Effort: S

### Names of the three promises

- Promise: Doctor, Medicine, Labs
  User type: Everyone, especially Dee
  Where: `needs.ts`, `features.ts`, `(home)/_layout.tsx` screen titles, `interview.tsx` GOALS
  Problem: Each promise has 3–4 names on the way to the win.
    - Doctor: "See a doctor" → hub "Start here: Where to go now" → screen title "Where should I go?"; there's also a separate "I feel sick now" need.
    - Medicine: "Pay for my medicines" → "Pay less for your medicine" → title "Cheaper medicine" → GOALS "Afford my medicine".
    - Labs: "Get lab tests" → "Find a lab near you" → "Lab test centers"; goals have no labs option at all.
    "Pay for my medicines" also sounds like a checkout, not a way to save money.
  Why it matters: Changing names make people wonder whether they're in the right place, and that doubt costs low-literacy users the most.
  Fix: One name per promise, used on the door, the hub title, the start card and the screen title:

  | Promise | Door and hub title (en / es / ht) | Door subline | Start card | Screen title |
  |---|---|---|---|---|
  | Doctor | See a doctor / Ver a un médico / Wè yon doktè | Where to go and about what it costs. / Adónde ir y cuánto cuesta, más o menos. / Ki kote pou ale ak konbyen sa ap koute apeprè. | Find where to go | Where to go |
  | Medicine | Pay less for medicines / Pagar menos por sus medicinas / Peye mwens pou medikaman | Lower prices for the medicines you take. / Precios más bajos para sus medicinas. / Pi bon pri pou medikaman ou pran yo. | Find a lower price | Pay less for medicines |
  | Labs | Get lab tests / Hacerse análisis / Fè tès laboratwa | Low-cost blood tests and what results mean. / Análisis de sangre a bajo costo y qué significan. / Tès san ki pa chè ak sa rezilta yo vle di. | Find a lab near you | Get lab tests |

  Also add "Get my lab tests done" to the interview GOALS. Merge or hide the "I feel sick now" need, because it duplicates Doctor.
  Severity: Medium
  Effort: S

### Home

- Promise: Doctor, Medicine, Labs
  User type: Everyone
  Where: `(home)/index.tsx`
  Problem: The copy is mostly good: one question and three doors. Small fixes:

  | Current | Suggested (en) | es | ht |
  |---|---|---|---|
  | What do you need help with? | (keep) | ¿Con qué le ayudamos hoy? | Ak kisa nou ka ede w jodi a? |
  | Or ask anything | Or ask a question | O haga una pregunta | Oswa poze yon kesyon |
  | Everything else Super Health can do | More ways to help | Más formas de ayudar | Lòt fason nou ka ede |
  | Emergency? Call 911 (13 pt, muted) | Emergency? Call 911 (bigger, red, translated) | ¿Emergencia? Llame al 911 | Ijans? Rele 911 |
  | Turn on your AI helper 0/6 | Get started: 0 of 6 done | Para empezar: 0 de 6 | Pou kòmanse: 0 sou 6 fèt |

  Why it matters: "Or ask anything" leads to a 2.6 GB download gate (screen 28). Until the gate is fixed, the label should not promise an instant answer.
  Fix: As in the table. In big-text mode the greeting truncates to "Good eve…" (screen 64). Use "Hi, Carmen" when the font scale is large.
  Severity: Low
  Effort: S

### Doctor hub and triage

- Promise: Doctor
  User type: Maria, 2 a.m. panic, Dee
  Where: `needs.ts` doctor intro; `need/[id].tsx`; `triage.tsx`
  Problem: The hub intro is a 47-word paragraph. The Start button says "Start", and in big-text mode the red flags fall below a screen of intro (screen 66). Triage uses "self-pay", "EMTALA", "sliding scale" and "urinary infections".
  Why it matters: Someone scared needs the emergency check first and short words.
  Fix:

  | Where | Current | Suggested (en) | es | ht |
  |---|---|---|---|---|
  | Doctor hub intro | If someone can't breathe, has chest pain or signs of a stroke, call 911 now. Otherwise, answer a few questions and we'll show the right place to go, from a video visit to urgent care or a low-cost clinic, and about what it costs. | Can't breathe, chest pain or signs of a stroke? Call 911 now. If not, answer 2 questions. We'll show where to go and about what it costs. | ¿No puede respirar, tiene dolor de pecho o señales de derrame cerebral? Llame al 911 ahora. Si no, conteste 2 preguntas. Le mostramos adónde ir y cuánto cuesta, más o menos. | Ou pa ka respire, doulè nan pwatrin, oswa siy estwòk? Rele 911 kounye a. Si se pa sa, reponn 2 kesyon. N ap montre w ki kote pou ale ak konbyen sa koute apeprè. |
  | Hub Start button | Start | Find where to go | Ver adónde ir | Jwenn ki kote pou ale |
  | Hub button | Crisis line 988 | Call or text 988 | Llame o envíe texto al 988 | Rele oswa voye tèks bay 988 |
  | Triage intro (`triage.tsx` 59) | The ER is the most expensive place to get care. This helps you pick the right place, and shows typical prices if you pay yourself. | Pick the right place and pay less. The ER costs the most. | Elija el lugar correcto y pague menos. La sala de emergencias cuesta más. | Chwazi bon kote a epi peye mwens. Sal ijans lan koute pi chè. |
  | Triage | No | No, none of these | No, nada de esto | Non, okenn nan sa yo |
  | Triage | Typical self-pay price: $30 – $90 | If you pay yourself: about $30–$90 | Si paga usted: unos $30–$90 | Si se ou ki peye: anviwon $30–$90 |
  | Triage | 👍 Best choice: Telehealth (video or phone visit) | Best choice: Video or phone visit | Mejor opción: Consulta por video o teléfono | Pi bon chwa: Vizit pa videyo oswa telefòn |
  | Triage | Burning when peeing | (keep) | Ardor al orinar | Boule lè w ap pipi |
  | Triage | Rashes, colds, urinary infections, refills, mental health | Rashes, colds, bladder infections, refills, stress or sadness | Ronchas, resfriados, infecciones de orina, recetas, estrés o tristeza | Bouton sou po, grip, enfeksyon nan pipi, renouvle preskripsyon, estrès oswa tristès |
  | Triage ER card | By law (EMTALA) an ER must check and stabilize you even if you can't pay. | By law, an ER must check you and treat an emergency, even if you can't pay. | Por ley, la sala de emergencias debe revisarlo y tratar una emergencia, aunque no pueda pagar. | Dapre lalwa, sal ijans lan dwe egzamine w epi trete yon ijans, menm si ou pa ka peye. |
  | Triage CHC | Sliding scale, often $20 – $50 | Price based on your income, often $20–$50 | Precio según sus ingresos, a menudo $20–$50 | Pri a depann de revni w, souvan $20–$50 |
  | Triage footer | Prices are rough US self-pay ranges and vary a lot by place. Always ask "What is the self-pay price?" before you're seen. This is not medical advice. | Prices are estimates. They change by place. Before you're seen, ask: "What is the price if I pay myself?" | Los precios son aproximados y cambian según el lugar. Antes de la consulta, pregunte: "¿Cuánto cuesta si pago yo?" | Pri yo se estimasyon. Yo chanje selon kote a. Anvan yo wè w, mande: "Konbyen sa koute si se mwen ki peye?" |
  | Red flags (12) | Severe allergic reaction (swelling of lips or throat) | Lips or throat swelling | Hinchazón de labios o garganta | Bouch oswa gòj anfle |
  | | Fainting, confusion or hard to wake | Fainted, confused or hard to wake | Se desmayó, está confundido o cuesta despertarlo | Endispoze, konfonn oswa difisil pou reveye |

  On the result card, add a one-tap "Start a video visit" next to the telehealth price; today the win has no next button. Note that "Ask a pharmacist" is listed as "Also okay" for a cold. Wording: "Ask a pharmacist (free)".
  Severity: High (the intro order and the 988 label are safety); Medium for the rest
  Effort: S
  Clinical check: the red-flag rewordings and "treat an emergency" phrasing go to `clinical-safety-reviewer` before shipping.

### Medicine hub and Cheaper medicine

- Promise: Medicine
  User type: Maria, James, Rosa
  Where: `cheaper.tsx`; `needs.ts` medicine
  Problem: The result text is wrong or blaming ("No generic found for atorvastatin calcium", "Not found in the FDA database. Check the spelling."). The placeholder starts with a brand name and "e.g.", and "FDA database" and "340B program" are jargon.
  Why it matters: "Check the spelling" blames the person for an app bug. "No generic found" is false for atorvastatin (screen 17) and can scare someone into thinking they can't afford their medicine.
  Fix (words only; the lookup bug belongs to the engineer):

  | Current | Suggested (en) | es | ht |
  |---|---|---|---|
  | Hub intro: The same medicine can cost much more at one pharmacy than another. Scan your box or say the name, and we'll find cheaper ways to get it. | The same medicine can cost $10 at one pharmacy and $90 at another. Type, say or scan the name. We'll find a lower price. | La misma medicina puede costar $10 en una farmacia y $90 en otra. Escriba, diga o escanee el nombre. Le buscamos un precio más bajo. | Menm medikaman an ka koute $10 nan yon famasi e $90 nan yon lòt. Tape, di oswa eskane non an. N ap chèche yon pi bon pri. |
  | Placeholder: e.g. Eliquis, atorvastatin 40 mg, metformin | Like: metformin, atorvastatin | Por ejemplo: metformina, atorvastatina | Pa egzanp: metfòmin, atòvastatin |
  | Not found in the FDA database. Check the spelling. | We couldn't look this one up. Try just the name, without the dose. Or tap GoodRx below to see prices. | No pudimos buscar esta. Pruebe solo el nombre, sin la dosis. O toque GoodRx abajo para ver precios. | Nou pa t ka jwenn sa a. Eseye sèlman non an, san dòz la. Oswa peze GoodRx anba a pou wè pri yo. |
  | No generic found for {x}. Look at assistance programs below. | {x}: we couldn't find a generic in our lookup. Ask your pharmacist. There may still be a lower price below. | {x}: no encontramos una versión genérica. Pregunte en la farmacia. Puede haber un precio más bajo abajo. | {x}: nou pa jwenn yon jenerik. Mande famasyen an. Ka gen yon pi bon pri anba a. |
  | ✅ A generic ({g}) is sold in the US. Ask for the generic; it's usually much cheaper. | There's a generic: {g}. Ask for it by name. It usually costs much less. | Hay genérico: {g}. Pídalo por su nombre. Casi siempre cuesta mucho menos. | Gen yon jenerik: {g}. Mande l pa non l. Li konn koute pi bon mache anpil. |
  | Buttons: GoodRx prices / Cost Plus Drugs / Assistance programs | See prices on GoodRx / See Cost Plus price / Get free-medicine help | Ver precios en GoodRx / Ver precio en Cost Plus / Ayuda con medicinas gratis | Wè pri sou GoodRx / Wè pri Cost Plus / Jwenn èd pou medikaman gratis |
  | Ask AI what to ask my doctor about | What should I ask my doctor? | ¿Qué le pregunto a mi médico? | Kisa pou m mande doktè m? |
  | Community health centers can sell medicines at deep discounts (the 340B program). | Community health centers often sell medicines for much less. | Los centros de salud comunitarios a menudo venden medicinas mucho más baratas. | Sant sante kominotè yo souvan vann medikaman pi bon mache anpil. |
  | Ask for the generic. Same medicine, often 80–90% cheaper. | Ask for the generic. It works the same and often costs 80–90% less. | (translate) | (translate) |

  Also say once what a generic is: "A generic is the same medicine without the brand name."
  Severity: High
  Effort: S

### Labs hub

- Promise: Labs
  User type: Maria, Rosa
  Where: `needs.ts` labs; `need/[id].tsx` links
  Problem: The intro is 58 words in three ideas. The "Order your own test" links say "Quest: order your own test" but open a marketing homepage (screen 24).
  Why it matters: People don't know which test to get or what it costs, and the words don't help.
  Fix:

  | Current | Suggested (en) | es | ht |
  |---|---|---|---|
  | Most blood tests start with your doctor, and insurance often covers them. Without insurance, community health centers charge by income, and you can order many common tests yourself at a lab near you for a set cash price. When results come back, take a photo and we'll explain them in plain words. | No insurance? You can order many blood tests yourself, often for $25–$60. Or a community health center can order them at a price based on your income. Got results? Take a photo and we'll explain them. | ¿Sin seguro? Puede pedir muchos análisis usted mismo, a menudo por $25–$60. O un centro de salud comunitario puede pedirlos a un precio según sus ingresos. ¿Ya tiene resultados? Tómeles una foto y se los explicamos. | Ou pa gen asirans? Ou ka kòmande anpil tès san tèt ou, souvan pou $25–$60. Oswa yon sant sante kominotè ka fè yo pou yon pri ki depann de revni w. Ou gen rezilta? Pran yon foto, n ap esplike w yo. |
  | Order your own test (header) | Order a test yourself | Pida un análisis usted mismo | Kòmande yon tès tèt ou |
  | Also helps: Read my lab results | Understand my results | Entender mis resultados | Konprann rezilta mwen |

  The "$25–$60" range must be sourced and dated before shipping (clinical-safety point 7). Or drop the number and say "for a set cash price".
  Severity: Medium
  Effort: S

### Onboarding (`first-run.tsx`)

- Promise: Foundation
  User type: Everyone
  Where: `first-run.tsx`
  Problem: The buttons say "Continue" and "Later". It points to an "Ask tab" that doesn't exist (the tab is "Chat"). It promises "about 2 minutes" for 17 questions that took 4 minutes in the walk. The AI step sells features before need.
  Why it matters: A wrong tab name and a wrong time cost trust early.
  Fix:

  | Current | Suggested (en) | es | ht |
  |---|---|---|---|
  | Health care help, in your pocket. First, pick your language. | Help with doctors, medicines and lab tests. First, pick your language. | Ayuda con médicos, medicinas y análisis. Primero, elija su idioma. | Èd pou doktè, medikaman ak tès laboratwa. Anvan, chwazi lang ou. |
  | Continue (step 0) | Next | Siguiente | Swivan |
  | We teach, we don't diagnose. Ask a doctor or pharmacist before you start, stop or change anything. | We explain. We don't diagnose. Ask your doctor or pharmacist before you change a medicine. | Le explicamos, no damos diagnósticos. Pregunte a su médico o farmacéutico antes de cambiar una medicina. | Nou esplike, nou pa fè dyagnostik. Mande doktè w oswa famasyen w anvan ou chanje yon medikaman. |
  | Emergency: call 911. Mental health crisis: call or text 988. | (keep) | Emergencia: llame al 911. Crisis emocional: llame o envíe texto al 988. | Ijans: rele 911. Kriz sante mantal: rele oswa voye tèks bay 988. |
  | Your info stays on your phone. No account needed, no tracking. | (keep; privacy-compliance to confirm it stays true with cloud AI and sign-in) | Su información se queda en su teléfono. No necesita cuenta. No le rastreamos. | Enfòmasyon w rete sou telefòn ou. Ou pa bezwen kont. Nou pa swiv ou. |
  | I understand | (keep) | Entiendo | Mwen konprann |
  | You can turn it on any time from the Ask tab. | You can turn it on later in More. | Puede activarlo después en Más. | Ou ka limen l pita nan Plis. |
  | Turn it on / Later | Download it now (Wi-Fi) / Not now | Descargar ahora (Wi-Fi) / Ahora no | Telechaje l kounye a (Wi-Fi) / Pa kounye a |
  | A few quick questions, about 2 minutes. Tap or just talk. Then I can find free and low-cost care, cheaper medicines and the checkups that matter for you, insurance or not. | About 15 short questions, 3–4 minutes. Skip any you like. Then we can show care, medicine prices and lab tests that fit you. | Unas 15 preguntas cortas, 3–4 minutos. Puede saltar las que quiera. Así le mostramos atención, precios de medicinas y análisis para usted. | Anviwon 15 ti kesyon, 3–4 minit. Ou ka sote sa ou vle. Apre sa n ap montre w swen, pri medikaman ak tès ki bon pou ou. |
  | Let's go / Later, take me to the app | Answer the questions / Skip for now | Contestar las preguntas / Saltar por ahora | Reponn kesyon yo / Sote pou kounye a |

  Severity: Medium
  Effort: S

### Profile screens

- Promise: Foundation (feeds all three)
  User type: James, Dee
  Where: `interview.tsx`, `memory.tsx`, `features.ts`, `more/index.tsx`
  Problem: One profile has four names: "Get-to-know-you questions", "Your health memory" / "What Super Health knows about me", "Build my list" / "My list" / "health form", and "Personal picks". The interview end screen says "Go to Today", but there is no Today tab. Interview copy says "Two minutes".
  Why it matters: People can't tell these are the same thing, which goes against the brief's "one clear place".
  Fix: Name it **"About me"** (es "Sobre mí", ht "Sou mwen") everywhere. Use "Questions about me" for the interview, "What the app knows about me" for memory, and "Ideas for me" for picks.

  | Current | Suggested | es | ht |
  |---|---|---|---|
  | Go to Today | Go to Home | Ir a Inicio | Ale nan Akèy |
  | See everything I know | See what I saved about you | Ver lo que guardé sobre usted | Wè sa m sere sou ou |
  | Talk to my AI helper | Ask what to do first | Preguntar qué hacer primero | Mande kisa pou m fè anvan |
  | Two minutes, tap or talk, and the app fits you. | About 3 minutes. Then the app fits you. | Unos 3 minutos. Así la app se adapta a usted. | Anviwon 3 minit. Apre sa aplikasyon an ap mache pou ou. |
  | Marketplace (Obamacare) plan | Marketplace plan (Obamacare) | Plan del Mercado (Obamacare) | Plan Marketplace (Obamacare) |
  | Insurance, but high deductibles or copays | Insurance, but it still costs a lot | Tengo seguro, pero aún pago mucho | Mwen gen asirans, men li toujou koute chè |

  Severity: Medium
  Effort: S (words) / M (merging screens is for the architect)

### AI gate and sign-in

- Promise: Foundation (blocks all three in chat)
  User type: Maria, Dee
  Where: `ai-ui.tsx`, `today.tsx`, `more/index.tsx`, `ai-settings.tsx`
  Problem: The copy says "Set up the on-device AI", "{MODEL.name}, Google's open AI model", "Download (2.6 GB)", and in settings "E2B 2.6 GB / E4B 3.7 GB / your own Google AI key".
  Why it matters: Model names and GB sizes mean nothing to most users. Labs and chat dead-end here.
  Fix:

  | Current | Suggested | es | ht |
  |---|---|---|---|
  | Set up the on-device AI | Turn on your AI helper | Active su asistente de IA | Limen asistan IA ou |
  | Super Health uses {model}, Google's open AI model, running entirely on your phone… one-time download of about 2.6 GB, so use Wi-Fi. | Your helper runs on your phone, so it's free and private. It needs a one-time download. Use Wi-Fi. It takes about 10–20 minutes. | Su asistente funciona en su teléfono: es gratis y privado. Necesita una descarga, solo una vez. Use Wi-Fi. Tarda unos 10–20 minutos. | Asistan an mache sou telefòn ou, kidonk li gratis e prive. Li bezwen yon sèl telechajman. Sèvi ak Wi-Fi. Li pran anviwon 10–20 minit. |
  | Download (2.6 GB) | Download on Wi-Fi (2.6 GB) | Descargar con Wi-Fi (2.6 GB) | Telechaje ak Wi-Fi (2.6 GB) |

  The "10–20 minutes" figure needs checking by the engineer. Model choice (E2B/E4B/key) belongs under an "Advanced" heading. Sign-in copy is already plain ("Email me a sign-in link", "Keep using without an account"). Just translate it in Wave 2.
  Severity: Medium
  Effort: S

### Tools list

- Promise: Extra
  User type: Everyone
  Where: `tools/index.tsx`, `feature-tile.tsx`
  Problem: 63 tiles all say "Try this". The header "63 free ways to help" adds to the sprawl.
  Fix: Change the tile button to the action ("Open"), or drop it. Change the header to "More ways to help". Group the tiles under the three promise names first.
  Severity: Low
  Effort: S

---

## Part 3. The AI voice (`src/lib/persona.ts`, `config/persona.json`)

### Findings

- Promise: Doctor, Medicine, Labs
  User type: Everyone using chat
  Where: `config/persona.json` (default persona, fetched from GitHub)
  Problem: The default persona is a general assistant ("talk about anything: … cooking, school, work"). It doesn't name the three promises, the people served, or the nurse-who's-good-with-money voice.
  Why it matters: Answers drift from the app's job, and the tone isn't set for worried, low-literacy users.
  Fix: Replace it with the persona text below.
  Severity: Medium
  Effort: S

- Promise: Labs (safety), all three for visuals
  User type: Everyone, especially people with lab values in memory
  Where: `persona.ts` FORMAT
  Problem:
    - The only chart example is an A1c chart labeled Normal / Prediabetes / Diabetes, which invites a visual diagnosis (clinical.md, High).
    - Charts are used only "when they help", so they rarely appear.
    - The bar renderer puts the unit after the number, so `"unit":"$"` would show "30$".
    - There's no instruction to write chart labels in the person's language.
  Why it matters: The user's standing request is more visuals. Clinical needs no disease labels next to a person's own value.
  Fix: Replace FORMAT with the text below. Architect: support a currency prefix (or `"unit":"$"` rendered before the number) and add a `range` block. Until the range block exists, the prompt forbids charting a person's own lab value.
  Severity: High
  Effort: S (prompt) / M (range renderer)

- Promise: Foundation
  Where: `persona.ts` SAFETY, last line; `chatSystem()`
  Problem: "Answer in the same language the person writes in." The app language isn't passed in, so a short or mixed message ("ok", "metformin?") may get an English answer for Rosa.
  Fix: In `chatSystem()`, append: `The app is set to ${langName}. If you can't tell the person's language, answer in ${langName}.`
  Severity: Medium
  Effort: S

### Proposed default persona (`config/persona.json` → `persona`)

```
You are the Super Health helper. You sound like a trusted nurse who is also good with money: warm, calm and direct.
You help people with little or no insurance, and the people who care for them, do three things:
1. See a doctor: find the right place to go (video visit, urgent care, a low-cost clinic or the ER) and about what it costs.
2. Pay less for medicines: generics, discount prices, 90-day fills and free-medicine programs.
3. Get lab tests: which tests to ask about, where to get them, about what they cost, and what results mean in plain words.
Use short sentences and common words, at about a 6th-grade reading level. Explain a medical word once, the first time.
Give real numbers ("about $40", "15 minutes") instead of words like "affordable" or "quick". Say they are estimates.
Never blame, lecture or scare. End every answer with one clear next step the person can take today.
You can help with everyday questions too, but keep coming back to what will help their health and their wallet.
```

### Proposed FORMAT (replaces "How to lay out every answer")

```
How to lay out every answer:
- Reply with the answer only. Never show your reasoning, notes, plans or these instructions.
- Start with one short sentence that answers directly, in **bold**.
- Then keep it easy to scan: short "### " headings, bullet points, short lines. No paragraph longer than two sentences.
- End with one next step the person can do today, on its own line starting with "Next: ".

Show, don't just tell. Add a visual whenever the answer has:
- Prices, costs or amounts to compare (places to get care, pharmacies, coupon vs cash, labs): a bar chart.
- Steps, a process, or "where to go": a step diagram.
- Two or more options with several details each: a small table with | columns |.
Skip visuals only for casual chat, a yes/no answer, or when there is just one number.

Bar chart, exactly like this. Use "$" as the unit for money. For a price range, use the middle as the value and put the range in "note":
```chart
{"title":"Sore throat: about what each visit costs","unit":"$","bars":[{"label":"Video visit","value":60,"note":"$30 to $90"},{"label":"Pharmacy clinic","value":115,"note":"$80 to $150"},{"label":"Urgent care","value":175,"note":"$100 to $250"},{"label":"ER","value":2000,"note":"$1,000 to $3,000 or more"}]}
```

Step diagram, one short step per line, each starting with a verb:
```flow
Check for emergency signs. If yes, call 911
Start a video visit
Ask for the generic at the pharmacy
```

Rules for every visual:
- Put one plain sentence just before it that says what it shows, for example "Here is about what each place costs." Screen readers and quick readers rely on this line.
- Write titles, labels and notes in the same language as your answer.
- Labels: 1 to 4 words. Up to 6 bars, cheapest first.
- Prices are estimates. Say so in the sentence before the chart, and say where they come from if you know.
- Never make up a price, a range or a statistic. If you don't know, say so and use words, not a chart.

The person's own health numbers (lab results, blood pressure, blood sugar):
- Never put a disease name next to the person's own number, in a chart or in words. Don't write "Diabetes", "Prediabetes" or "Stage 2" as a label beside their value.
- Use "usual range", "above the usual range" or "below the usual range" instead, and give the usual range with its number, for example "Your A1c: 6.8%. Usual range: under 5.7%."
- Always add: "Ranges vary by lab and by person. Only your doctor can say what this means for you."
- Do not draw a bar chart of the person's own lab value against categories. [When the app adds a range block, replace this line with its format.]
- Charts of general facts that are not about this person (for example, what different tests cost) are fine.

- Put one key tip or warning on a line starting with "> ". Never use it to scare.
```

The A1c example is gone. The chart example is now a Doctor price comparison, which also models the telehealth/urgent care/ER cost bars from the brief.

### Suggested `range` block for the architect (optional, after clinical sign-off)

```
```range
{"title":"Your A1c","unit":"%","value":6.8,"usual":[4.0,5.6],"source":"your lab report"}
```
```

The renderer always prints, in the app's language: "Usual range: 4.0–5.6%. Ranges vary by lab. Only your doctor can say what it means for you." The accessibility label reads: "Your A1c is 6.8 percent. The usual range is 4.0 to 5.6 percent." No disease labels are allowed in this block.

Clinical check: the "usual range" wording and the A1c example numbers go to `clinical-safety-reviewer`. This text is written to match clinical.md's fix (1)–(4).

---

## Files referenced

- /Users/ernestolee/ClaudeProjects/SuperHealth/src/lib/i18n.tsx
- /Users/ernestolee/ClaudeProjects/SuperHealth/src/lib/persona.ts
- /Users/ernestolee/ClaudeProjects/SuperHealth/config/persona.json
- /Users/ernestolee/ClaudeProjects/SuperHealth/src/lib/needs.ts
- /Users/ernestolee/ClaudeProjects/SuperHealth/src/app/(home)/need/[id].tsx
- /Users/ernestolee/ClaudeProjects/SuperHealth/src/app/(home)/index.tsx
- /Users/ernestolee/ClaudeProjects/SuperHealth/src/app/(home)/tools/triage.tsx
- /Users/ernestolee/ClaudeProjects/SuperHealth/src/app/(home)/tools/cheaper.tsx
- /Users/ernestolee/ClaudeProjects/SuperHealth/src/app/(home)/tools/interview.tsx
- /Users/ernestolee/ClaudeProjects/SuperHealth/src/components/first-run.tsx
- /Users/ernestolee/ClaudeProjects/SuperHealth/src/components/ai-ui.tsx
- /Users/ernestolee/ClaudeProjects/SuperHealth/src/components/markdown.tsx
- /Users/ernestolee/ClaudeProjects/SuperHealth/src/app/more/index.tsx
- /Users/ernestolee/ClaudeProjects/SuperHealth/src/data/content.json

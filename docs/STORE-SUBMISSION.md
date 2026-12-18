# Super Health — store submission kit

Copy and paste these answers into App Store Connect and Google Play Console. They match what the app does today (phase 1). Revisit them before shipping phase 2 (sensors, Gemma).

## 1. Who publishes it

- **Apple:** enroll or publish as an **Organization** (your business, with a D-U-N-S number), not as an individual. Guideline 5.1.1(ix) expects health apps to come from a legal entity.
- **Google:** use an **Organization** developer account for the business. Google requires organization accounts for health apps.
- Seller name and support URL should be the business's.

## 2. Privacy

- **Privacy policy URL:** `docs/privacy.html`. Host it with GitHub Pages (repo Settings → Pages → branch, `/docs`). The URL will be `https://fenago.github.io/superhealth/privacy.html`. The same text is in the app under More → Privacy policy.
- **Apple App Privacy (nutrition label):** See `app-store-privacy-label.md` (sign-in data if the person signs in, and diagnostics not linked to the person). No ads or tracking. No App Tracking Transparency prompt is needed.
- **Google Data safety:**
  - Does your app collect or share any of the required user data types? **No.**
  - Is all user data encrypted in transit? Answer **Yes** (only OTA updates use the network, over HTTPS).
  - Do you provide a way for users to request that their data be deleted? **Yes.** "Clear my info" is in the app, and deleting the app deletes everything.
- **Google Health apps declaration:** pick **Health & fitness / Medical reference / Health education**. Answer **No** to: medical device, clinical decision support for professionals, Health Connect, prescriptions, government. Add a disclaimer in the description (see below).

## 3. Age rating

- **Apple** (2026 questionnaire): Medical or treatment information: **Infrequent/Mild** (general education). Everything else: **None**. Unrestricted web access: **No** (links open outside pages one at a time in the in-app browser). Expected result: **12+** or similar. Choose a higher rating if Apple's tool suggests one.
- **Google (IARC):** category **Reference, News, or Educational**. Answer **No** to violence, sexuality, language, controlled substances, gambling, user interaction and sharing location. Expected result: **Everyone / PEGI 3**.
- Mark the app **not designed for children** in Google's Target audience section (choose 18+).

## 4. Store listing copy (avoids "diagnose", "treat", "cure")

**Name:** Super Health  
**Subtitle (Apple, 30 chars):** Health ideas to ask your doctor  
**Short description (Google, 80 chars):** A plain-language health list to talk over with your doctor or pharmacist.

**Description:**

> Super Health is a free, private, plain-language guide to staying healthy: everyday habits, screening tests, vaccines, home remedies and supplements, and how to pay for care without insurance. Each item is rated by the strength of the evidence behind it.
>
> Build your own list: answer a few questions (age, conditions, medicines, lab numbers) and get a short, personal list of things to ask your doctor or pharmacist about, plus a one-page summary to bring to your next visit.
>
> • Works in English, Spanish and Haitian Creole
> • No account, no ads, no tracking. What you enter stays on your phone
> • Links to low-cost pharmacies, clinics and telehealth
>
> Super Health is for education only. It is not medical advice and does not replace a doctor, nurse or pharmacist. Never stop or change a prescription without talking to your prescriber. In an emergency, call 911.

**Keywords (Apple):** health,wellness,checklist,screening,vaccines,supplements,pharmacy,insurance,cholesterol,habits

## 5. Notes for App Review (Apple: App Review Information → Notes)

> Super Health is an educational health-reference app published by [Business name]. No sign-in is required and no data is collected. Everything the user enters in "My list" is stored only on the device (AsyncStorage) and can be deleted in the app.
>
> The app does not diagnose or treat. A one-time screen on first launch explains this. Every result screen tells users to check with a clinician or pharmacist, and medication-related add-ons sit behind a separate acknowledgement that says never to stop or change a prescription.
>
> Content sources are listed in More → Main sources (CDC, USPSTF, FDA, NIH and peer-reviewed studies). Emergency numbers (911, 988) are on the home screen.
>
> To test: open the My list tab, tick a few boxes (for example age 52, high cholesterol), type "rosuvastatin" under medicines, and tap Build my list.

## 6. Done in the app for review

- Peptide and "longevity supplement" categories, peptide clinics and peptide sources are removed from the store version (`scripts/import-artifact.mjs`, look for "App store version").
- Medication section is renamed "Add-ons to discuss with your prescriber", has a stronger warning, and sits behind a one-time "I understand" tap.
- A first-launch "Before you start" screen (education only, talk to a professional, never stop a prescription, 911/988, privacy).
- Privacy policy in the app and as a web page.
- `ITSAppUsesNonExemptEncryption: false` in `app.json`, so builds skip the export-compliance question.

## 7. Still open (needs you)

- **Clinician review.** The About page says the content "has not yet been reviewed by a licensed clinician." Reviewers may cite that. The best fix is a named licensed reviewer (MD, DO, PharmD, NP or PA) who reviews the list, after which we change that line to "Reviewed by …, [date]". Removing the sentence without a review is not recommended.
- **App icon and screenshots.** The placeholder Expo icon must be replaced before submitting.
- **Business details** for the seller name, support URL and contact email.

## 8. Phase 2 checklist (sensors and Gemma)

- Add a purpose string for every permission in `app.json` (camera, microphone, motion, location, HealthKit), in plain words saying what it is for. Ask only when the user taps the feature, never on launch.
- **HealthKit:** turn on the entitlement, never store HealthKit data in iCloud, never use it for ads, and mention HealthKit in the description. Update the privacy label, which will still be "Data Not Collected" if everything stays on the device.
- **Google Health Connect:** fill in the Health Connect declaration with each data type and why it is needed.
- **Gemma (on-device AI):** label output as AI-generated and for education only. Add a "Report this answer" button (Apple 1.2 and Google's AI-generated content policy). Keep the model on the device. Download the model after install, with a size warning (about 2.6 GB for E2B), not inside the app bundle.
- Re-check the age rating once AI chat is added. Apple may ask about user-generated or unrestricted content.

## Phase 4: AI (Gemma on the phone, optional Google key)

- **Model download.** Gemma 4 E2B (2.6 GB, Apache 2.0) is downloaded by the app on first use from Hugging Face (`litert-community/gemma-4-E2B-it-litert-lm`) and checked against its SHA-256. It is not bundled in the binary. Say so in App Review notes: "AI features download a 2.6 GB open model on first use after the user taps Download."
- **Entitlements.** `react-native-litert-lm` is set to add Extended Virtual Addressing and Increased Memory Limit. Both need the paid Apple Developer account (already needed for HealthKit). Enable both capabilities on the App ID before the first EAS build.
- **iOS floor.** `ios.deploymentTarget` is 16.4 (required by the AI engine).
- **Privacy label.** The on-phone AI collects nothing. The optional Google key sends the user's question, photo and needed list details straight from the phone to Google, under the user's own Google account. We never receive it. Open item: confirm with counsel whether this changes "Data Not Collected". The conservative choice is to declare Health & Fitness and Photos as "Data Linked to You: No, Used for: App Functionality", with a note that it applies only when the user adds their own key.
- **Medical guardrails.** Every AI answer is labeled "AI-generated · education, not medical advice", has a Report button, and the system prompt forbids telling anyone to stop a prescription and points to 911/988 for emergencies.
- **Review notes.** Reviewers can test the AI without downloading by pasting a Google AI Studio key in More > AI settings. Provide a test key in App Store Connect review notes, not in the repo.

## Phase 5: the 15 additions

- **New network calls** (all in the privacy policy): api.fda.gov drug/label and drug/ndc (medicine names only), api.weather.gov (rounded location), api.open-meteo.com and air-quality-api.open-meteo.com (rounded location). Open item: Open-Meteo's free API is for non-commercial use. Fine while the app is free; buy their API plan if that changes.
- **Apple Health write.** The meter reader can now save blood pressure and blood sugar to Apple Health (NSHealthUpdateUsageDescription set). Declare "writes health data" in the review notes.
- **Microphone.** Doctor visit notes uses speech recognition (no audio saved). The screen tells people to get everyone's consent first (Florida and California are all-party consent states).
- **Age rating / medical claims.** Triage shows typical self-pay price ranges and sends any red-flag symptom to 911/988 first. All AI letters say "drafted by AI; read before sending".
- **Review notes.** The coverage checker, hospital financial help, call scripts, triage, refills, interaction checker and doctor report all work without the AI, so reviewers can test them right away.

# App Store privacy label (draft)

Draft for App Store Connect → App Privacy. Based on the privacy audit (docs/audits/2026-12-12/privacy.md), the
policy (docs/privacy.html) and the privacy manifest (`app.json` → `ios.privacyManifests`). These three must agree.
Review before each release; a human enters this in App Store Connect.

## Tracking

**No.** The app does not track people across other companies' apps or websites. No ads. One diagnostics SDK (Expo Observe, see below).
Manifest: `NSPrivacyTracking: false`, no tracking domains.

## Data linked to you

Collected only if the person chooses to sign in. All are used for **App Functionality** only. None used for tracking.

| Category | Data type | Why | Manifest key |
|---|---|---|---|
| Contact Info | Email Address | Sign-in (Supabase) | `NSPrivacyCollectedDataTypeEmailAddress` |
| Contact Info | Name | Shown in the app, if Apple or Google shares it | `NSPrivacyCollectedDataTypeName` |
| Identifiers | User ID | Supabase account ID | `NSPrivacyCollectedDataTypeUserID` |

In App Store Connect, mark each as: linked to the user's identity, not used for tracking, purpose App Functionality.

## Data not linked to you

Error reports through Expo Observe (`src/lib/error-report.ts`), on unless the person turns off More → Send error reports.
Purpose: **App Functionality**. Not used for tracking. The only identifier is a random number for the installation.

| Category | Data type | What | Manifest key |
|---|---|---|---|
| Diagnostics | Crash Data | Crash reports, with the error text cleaned on the phone | `NSPrivacyCollectedDataTypeCrashData` |
| Diagnostics | Performance Data | How fast the app starts | `NSPrivacyCollectedDataTypePerformanceData` |
| Diagnostics | Other Diagnostic Data | Errors the app recovered from, cleaned on the phone | `NSPrivacyCollectedDataTypeOtherDiagnosticData` |

"Report a problem" is sent by the person from their own email or share sheet. If a support address is set
(`app.json` → `extra.supportEmail`), also declare User Content → Customer Support.

## Data not collected

Answer "not collected" for: Health and Fitness, Location, Photos or Videos, Audio, Contacts, User Content,
Browsing and Search History, Usage Data, Financial Info, Sensitive Info, Other Data.

Why this is accurate:
- Health data, My list, memory, history, readings, photos, audio transcripts and calendar stay on the phone.
  Apple's definition of "collect" is transmitting data off the device in a way the developer (or its partners)
  can access. We never receive them.
- Public lookups (openFDA, NLM RxNorm/MedlinePlus, CMS NADAC and NPI Registry, National Weather Service,
  Open-Meteo) receive a medicine name, a doctor search or a rounded location with no identifier, and are not
  our partners. Location sent to weather services is rounded to about 1 km (coarse) and not retained by us.
- Google Gemini: data goes to Google only when the person pastes **their own** Google AI key and agrees, per
  type, on the consent screen in AI settings. It goes to the person's own Google account under Google's terms,
  not to us or a partner of ours. The policy discloses it. If App Review asks, explain it in the review notes.

## When Super Health Plus opens (not in this build)

Add, linked to the user, App Functionality, not tracking:
- **Purchases → Purchase History** (RevenueCat and Apple). Manifest: `NSPrivacyCollectedDataTypePurchaseHistory`.
- User ID is already listed (the RevenueCat app user ID is the Supabase user ID).

Also add the Purchase History entry to `app.json` `ios.privacyManifests.NSPrivacyCollectedDataTypes` and update
the "Purchases" section of the policy.

## Review notes to include

- The app gives health education and navigation, not diagnosis or treatment.
- Accounts are optional. Account deletion: More → Account → Delete account (deletes the Supabase account and
  rows, revokes Sign in with Apple, deletes the RevenueCat customer).
- Erase everything on the phone: More → Your privacy → Erase everything on this phone.
- Background audio (`UIBackgroundModes: audio`) is for the overnight cough and snore check, which counts sounds
  while the phone sits by the bed. No audio is saved. Steps to see it: More → Everything Super Health can do → the overnight cough and snore check (`/tools/night`) → Start.
- The optional Google AI key: AI settings → paste a key → consent screen lists each kind of data, all off by default.

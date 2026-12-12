/** Privacy policy shown in the app (More > Privacy policy) and published at docs/privacy.html. Keep both in sync. */
export const PRIVACY_UPDATED = 'December 12, 2026';

export const PRIVACY: { h: string; p: string }[] = [
  {
    h: 'The short version',
    p: 'Super Health does not sell or share your personal information, and it works fully without an account. Signing in is optional. If you sign in, we keep only what your account needs (see “Optional sign-in” below). Nothing else you type is sent to us. Nothing is sent to anyone else either, unless you choose to add your own Google AI key (see “Your own Google AI key” below).',
  },
  {
    h: 'Optional sign-in',
    p: 'You can use Super Health without an account. If you choose to sign in with Apple, Google or email, our sign-in service (Supabase) stores your email address, your name if Apple or Google shares it, an account ID and when you last signed in. We use this only to sign you in and to let your plan follow you to a new phone. Your health information, My list and everything else you enter stay on your phone and are not sent with your account. You can delete your account at any time in More → Account, which removes it from our servers.',
  },
  {
    h: 'What stays on your phone',
    p: 'If you use “My list”, the answers you enter (such as age, conditions, medicines and lab numbers) and your language choice are saved only on your own phone, so they are there next time. You can delete them at any time with “Clear my info” on the My list or More tabs, or by deleting the app.',
  },
  {
    h: 'What we do not do',
    p: 'We do not use analytics, advertising, tracking or third-party SDKs that collect data. We do not use your information for advertising, data mining or any purpose other than showing you your own list.',
  },
  {
    h: 'Camera, motion, location and reminders',
    p: 'These are used only when you open the feature that needs them, and only after you allow it. The camera reads medicine barcodes and takes photos for the AI readers (medicine labels, meals and lab reports). Pictures are never saved by Super Health and are only sent anywhere if you use your own Google AI key. Step counts are read from your phone’s motion sensor and stay on it. Your location is only passed to your maps app when you search for care near you. Reminders are scheduled on your phone like an alarm.',
  },
  {
    h: 'Medicine lookups',
    p: 'When you scan a medicine barcode, only the barcode number is sent to the U.S. Food and Drug Administration’s free public drug database (openFDA) to find the product. Nothing that identifies you is sent with it.',
  },
  {
    h: 'Apple Health, Face ID and voice',
    p: 'If you connect Apple Health, Super Health only reads the numbers you allow (such as steps, heart rate, blood pressure, weight, glucose and sleep) and shows them on your phone. It only writes to Apple Health when you tap Save on a blood pressure or blood sugar reading, and never sends that data anywhere. Health data is never used for advertising or shared with anyone. Face ID or Touch ID is handled by your iPhone; Super Health only learns whether the unlock worked. Voice typing uses your phone’s speech recognition to turn your words into text.',
  },
  {
    h: 'On-phone AI',
    p: 'The AI features (Ask about my list, the medicine label reader, What’s on my plate and the lab report reader) use Gemma 4, an open AI model from Google that Super Health downloads once to your phone from Hugging Face (about 2.6 GB). After that it runs entirely on your phone. Your questions, photos and list never leave the phone. Downloading the model sends a normal file request to Hugging Face with no information about you.',
  },
  {
    h: 'Your own Google AI key (optional)',
    p: 'If you choose to paste your own Google AI Studio key in AI settings, your questions, photos and the parts of My list needed to answer are sent to Google’s Gemini API to get an answer. Google handles that data under its own terms for your key. Free keys may let Google use what you send to improve its products; paid keys do not. Your key is stored in your phone’s secure keychain and is only sent to Google. You can remove the key at any time in AI settings. Super Health never sees your key or your data.',
  },
  {
    h: 'Other public lookups',
    p: 'Some features look things up in free public databases. Only what is needed is sent, never your name or health details: medicine names to the FDA’s drug label and drug directory databases (interaction checker, cheaper medicine finder), and your approximate location to the US National Weather Service and Open-Meteo (heat, storm and air alerts). Each service sees a normal internet request from your phone.',
  },
  {
    h: 'Microphone and doctor visit notes',
    p: 'Doctor visit notes uses your phone’s speech recognition to turn what’s said into text. No audio is saved. Your iPhone does this on the phone when it can; otherwise Apple’s speech service processes it under Apple’s privacy policy. The notes and summaries are saved only on your phone. Always ask everyone’s permission before taking notes; some states require it.',
  },
  {
    h: 'Sharing is up to you',
    p: 'If you tap Share or Copy, your phone’s share sheet or clipboard is used, and you choose where it goes. We never see it.',
  },
  {
    h: 'Links to other websites',
    p: 'Some items link to outside websites such as pharmacies, clinics and government pages. Those sites have their own privacy policies.',
  },
  {
    h: 'App updates',
    p: 'The app may download updated content from Expo, the service we use to deliver updates. That request contains standard technical information (such as the app version and phone platform) and none of the information you enter.',
  },
  {
    h: 'Children',
    p: 'Super Health is meant for adults. It is not directed to children under 13, and it collects no information from anyone.',
  },
  {
    h: 'Changes and contact',
    p: 'If this policy changes, we will update this page and the date below. Questions? Use “Report a mistake” in the More tab.',
  },
];

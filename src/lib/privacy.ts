/* eslint-disable @typescript-eslint/no-require-imports */
import { DevSettings, Platform } from 'react-native';

import { clearKey } from '@/lib/cloud-ai';
import { resetCloudConsent } from '@/lib/consent';
import { setSensitiveToCloud } from '@/lib/sensitive-cloud';
import { forAndroid, isAndroidOS } from '@/lib/platform-words';
import { forgetEverything } from '@/lib/repo/forget';

/** Privacy policy shown in the app (More > Privacy policy) and published at docs/privacy.html. Keep both in sync. */
export const PRIVACY_UPDATED = 'December 16, 2026';

const PRIVACY_IOS: { h: string; p: string }[] = [
  {
    h: 'The short version',
    p: 'Super Health works without an account. We do not sell or share your information, and there are no ads or tracking. What you enter is saved on your phone. Information leaves your phone only in these cases: if you sign in (our sign-in service, Supabase), if you buy Plus once it opens (Apple and RevenueCat), when a feature looks something up in a free public database (such as a medicine name or the weather), and if you add your own Google, Anthropic or Ollama AI key and agree to what is sent. If something breaks, a report about the error, without your health information, goes to Expo; you can turn that off. Your health information is never sent to an AI company unless you turn that on yourself, one kind at a time.',
  },
  {
    h: 'What stays on your phone',
    p: 'My list (age, conditions, medicines, allergies, lab numbers), family profiles, what the AI helper remembers, your health history (doctor visit notes, translated conversations, scans and the links between them), readings and logs (blood pressure, blood sugar, doses, mood, sleep, journal, check-ins), your emergency card, household and income answers, reminders and settings. They are kept in the app’s private storage, protected by your iPhone’s encryption. We cannot see them.',
  },
  {
    h: 'Erasing your information',
    p: '“Erase everything on this phone” in More deletes all of the above, your own AI keys (Google, Anthropic, Ollama), your reminders and the pharmacy arrival tip, and signs you out. It cannot be undone. The downloaded AI model stays, so you don’t have to download it again. “Clear my list only” clears just the health form for the person you are looking at. Deleting the app also deletes everything on the phone.',
  },
  {
    h: 'Optional sign-in',
    p: 'If you sign in with Apple, Google or email, our sign-in service (Supabase) stores your email address, your name if Apple or Google shares it, an account ID and when you signed in. Apple or Google confirm who you are. We use this only to sign you in and let your plan follow you to a new phone. Your health information is not sent with your account. You can delete your account in More → Account. That deletes your account and anything linked to it on our servers, asks Apple to cancel Sign in with Apple for Super Health, and deletes your purchase record at RevenueCat.',
  },
  {
    h: 'Purchases',
    p: 'Super Health Plus is not available yet. When it opens, Apple will handle payment. Our subscription service, RevenueCat, will receive your account ID, your purchase history and basic device information, only to know whether your plan is active. We never see your card.',
  },
  {
    h: 'The AI helper on your phone',
    p: 'The AI helper normally runs entirely on your phone, using Gemma, an open AI model that Super Health downloads once from Hugging Face. The download is a normal file request (Hugging Face sees your internet address). After that, your questions, photos and health information stay on the phone.',
  },
  {
    h: 'Your own Google AI key (optional)',
    p: 'You can choose to paste your own Google AI Studio key in AI settings. Nothing is sent to Google until you also read and agree to a screen that lists what will be sent. Then, what you type, say or photograph for the AI is sent to Google’s Gemini API to answer it. Each of these is off until you turn it on: My list and what the app remembers; Apple Health and saved readings; your location; your health history (visit notes, translations and scans); and work in the background (the daily brief and memory building). If background work is off, those jobs use the AI on your phone, or wait. Google handles what you send under its terms for your key. Free keys may let Google use it to improve its products. Your key is kept in the iPhone Keychain and sent only to Google. You can change your choices, or remove the key, at any time in AI settings.',
  },
  {
    h: 'Your own Anthropic key (optional)',
    p: 'You can also choose, under “Other options” in AI settings, to paste your own Anthropic API key. It works like the Google key: nothing is sent until you read and agree to a screen that lists what will be sent, and the same five choices are each off until you turn them on. Then what you type, say or photograph for the AI is sent straight from your phone to Anthropic’s API to answer it. Super Health has no server in between. Anthropic handles what you send under its terms for your key. Your key is kept in the iPhone Keychain and sent only to Anthropic.',
  },
  {
    h: 'Your own Ollama key (optional)',
    p: 'You can also choose, under “Other options” in AI settings, to paste your own Ollama key, to use open AI models (such as Gemma) that run in Ollama’s cloud. It works like the Google and Anthropic keys: nothing is sent until you read and agree to a screen that lists what will be sent, and the same five choices are each off until you turn them on. Then what you type, say or photograph for the AI is sent straight from your phone to Ollama’s API (ollama.com) to answer it. Super Health has no server in between. To show the list of models, the app also asks ollama.com which models it offers; nothing about you is sent with that. Ollama handles what you send under its own terms and privacy policy (ollama.com/privacy); Ollama says it does not use what you send to train its models. Your key is kept in the iPhone Keychain and sent only to Ollama.',
  },
  {
    h: 'Sensitive results and your own AI key',
    p: 'Sensitive results (HIV, STD, pregnancy and drug tests) are left out of what Super Health sends to your own Google, Anthropic or Ollama key, even when the choices above are on. If you want your own AI to see them too, you can turn on “Let my own cloud AI see sensitive results” in AI settings. It is off until you turn it on, and the app asks you to confirm first. The AI cannot turn it on for you. You can turn it off at any time, and that takes effect at once. Either way, sensitive results are never shown in notifications or on Home, and are never sent to Super Health. Photos are read on your phone first. If a photo shows a sensitive result, your AI gets the phone’s reading of it without those lines, not the picture. If the phone can’t read a photo, the app asks before sending it, and you can choose to read it on your phone only. A skin spot named for a private condition is compared on your phone only.',
  },
  {
    h: 'Apple Health',
    p: 'If you connect Apple Health, Super Health reads only the numbers you allow (such as steps, flights climbed, heart rate, blood pressure, weight, blood sugar and sleep, and from an Apple Watch or AirPods: time in daylight, wrist temperature, breathing disturbances, sleep apnea and high blood pressure notifications, ECG results and hearing tests) to show them to you and keep them in your record on this phone. Once connected, new readings (up to a year back the first time) are added each time you open the app. It writes to Apple Health only when you tap Save on a blood pressure or blood sugar reading. Apple Health data is never sent to us, never used for advertising and never sold. It is sent to Google only if you use your own Google key and turn on “Apple Health and readings”.',
  },
  {
    h: 'Public lookups',
    p: 'Some features look things up in free public databases. Your name, account and saved list are never sent with these requests, but each service sees a normal internet request from your phone. Medicine names and barcodes go to the U.S. Food and Drug Administration (openFDA: product, label and recall data) and the National Library of Medicine (RxNorm/RxNav for names and ingredients, MedlinePlus for plain-language health topics). A private topic or test code (HIV, STDs, pregnancy, drug use) is never looked up online; the app explains it with its own built-in words. Medicine names may also be checked against the federal drug price list (NADAC, from CMS). A medicine name is health information, so these lookups happen only when you use a medicine feature. Doctor searches send the specialty, name and city, state or ZIP code you search for to the national NPI Registry (CMS). Weather and air alerts send your location, rounded to about a kilometer, to the U.S. National Weather Service and Open-Meteo.',
  },
  {
    h: 'Location',
    p: 'While you use the app, your location is used to find care nearby (it is passed to your maps app), for weather and air alerts, and to search for doctors in your area. If you turn on the pharmacy arrival tip and allow “Always”, your iPhone notices when you arrive at the one pharmacy you saved and shows a reminder. If you turn on Outdoors (off by default), your location is also used while the app is open to measure your outdoor walking speed and how far you get from home; only daily totals are saved in your record on your phone, and “home” is a rough area about a city block wide, kept only as a setting. No places or routes are saved, and it never runs in the background. During a health check, if you already allowed location, your phone’s speed is used to warn you that you’re in a moving car; it is not saved. Your location is not sent to us.',
  },
  {
    h: 'Calendar',
    p: 'If you allow it, Super Health reads upcoming events on your phone’s calendar to find doctor appointments and help you prepare. Your calendar is read on the phone and not sent to us.',
  },
  {
    h: 'Camera, photos, microphone and speech',
    p: 'The camera scans medicine barcodes and takes photos of labels, meals, meters, bills and lab reports for the AI readers. Photos you pick work the same way. Super Health does not keep the pictures. They are read on your phone, or sent to Google, Anthropic or Ollama only if you use your own key. The microphone is used for voice typing, doctor visit notes, the translator and the overnight cough and snore check. No audio is saved. Speech is turned into text on the phone when possible; otherwise Apple’s speech service does it under Apple’s privacy policy. Notes and transcripts are saved only on your phone. Always ask permission before recording other people; some states require it.',
  },
  {
    h: 'Lock Screen emergency card',
    p: 'If you add the emergency card widget to your Lock Screen, your name, emergency contact, allergies, medicines and conditions can be read without unlocking your phone. That is so first responders can see them. You can hide it in the emergency card settings or remove the widget.',
  },
  { h: 'Face ID', p: 'Face ID or Touch ID for the app lock is handled by your iPhone. Super Health only learns whether the unlock worked.' },
  {
    h: 'AI personality and app updates',
    p: 'When the app opens, it downloads the default AI personality text from our public GitHub page, so we can improve how the helper talks. Nothing about you is sent, but GitHub sees a normal internet request. If the download fails, the copy built into the app is used. The safety rules (such as calling 911 or 988) are built into the app and cannot be changed this way. The app may also download updates from Expo, which sees the app version and phone type.',
  },
  {
    h: 'Services we use',
    p: 'Supabase (sign-in, only if you sign in). RevenueCat and Apple (purchases, once Plus opens). Hugging Face (one-time AI model download). Google Gemini API (only with your own key and your consent). Anthropic API (only with your own key and your consent). U.S. Food and Drug Administration, openFDA (medicine products, labels and recalls). National Library of Medicine, RxNorm/RxNav and MedlinePlus (medicine names and health topics). CMS NADAC (drug prices) and the CMS NPI Registry (doctor search). U.S. National Weather Service and Open-Meteo (weather and air alerts). GitHub (default AI personality text). Expo (app updates and error reports). Apple (Sign in with Apple, speech recognition, maps, Apple Health on your phone).',
  },
  {
    h: 'Sharing and links',
    p: 'If you tap Share or Copy, your phone’s share sheet or clipboard is used, and you choose where it goes. Links to pharmacies, clinics and government sites open those sites, which have their own privacy policies.',
  },
  {
    h: 'Error reports and “Report a problem”',
    p: 'When something in the app breaks, it sends an error report to Expo, the service we use to build the app. The report says what part of the app broke, with the app version, phone model, system version, how quickly the app started and a random number for this installation. Words in an error that could be personal are taken out on your phone first. It never includes your health information, what you type, your photos, your account or which screen you were on. You can turn this off in More → Send error reports; the phone then deletes what was waiting and sends nothing. “Report a problem” is separate and sends nothing by itself: it makes a report with what you write, a picture of the screen, and, if you did one just before, the readings from your last check. You see it all, can leave out the picture and the readings, and send it yourself from your own email or share sheet. A picture of the screen can show health information, so look at it first.',
  },
  { h: 'Children', p: 'Super Health is meant for adults. It is not directed to children under 13, and we do not knowingly collect information from children.' },
  {
    h: 'Changes and contact',
    p: 'If this policy changes, we will update this page and the date below. Questions about privacy? Use “Report a mistake” in the More tab, or the support contact on our App Store page.',
  },
];

/**
 * Android wording of the same policy. Sections that differ in substance (Lock Screen, Face ID, Apple
 * services, payments) are rewritten here; then forAndroid (platform-words.ts) swaps the rest
 * (Apple Health → Health Connect, iPhone → phone). docs/privacy.html still has the iPhone wording.
 */
const ANDROID_SECTIONS: Record<string, { h: string; p: string }> = {
  'Lock Screen emergency card': {
    h: 'Emergency card widget',
    p: 'If you add the emergency card widget to your home screen, your name, emergency contact, allergies, medicines and conditions show on it, so anyone using your phone can read them. For first responders, you can also add these details to Emergency information in your phone’s Safety app or Settings, which Android shows without unlocking. You can hide the card in the emergency card settings or remove the widget.',
  },
  'Face ID': { h: 'Fingerprint and face unlock', p: 'Your fingerprint, face unlock or screen lock for the app lock is handled by Android. Super Health only learns whether the unlock worked.' },
};
const ANDROID_WORDS: [string, string][] = [
  ['(Apple and RevenueCat)', '(Google Play and RevenueCat)'],
  ['If you sign in with Apple, Google or email', 'If you sign in with Google or email'],
  ['your name if Apple or Google shares it', 'your name if Google shares it'],
  ['Apple or Google confirm who you are', 'Google confirms who you are'],
  [', asks Apple to cancel Sign in with Apple for Super Health,', ','],
  ['When it opens, Apple will handle payment.', 'When it opens, Google Play will handle payment.'],
  ['iPhone Keychain', 'phone’s secure storage (Android Keystore)'],
  ['otherwise Apple’s speech service does it under Apple’s privacy policy', 'otherwise Google’s speech service does it under Google’s privacy policy'],
  ['RevenueCat and Apple (purchases, once Plus opens)', 'RevenueCat and Google Play (purchases, once Plus opens)'],
  ['Apple (Sign in with Apple, speech recognition, maps, Apple Health on your phone)', 'Google (speech recognition, maps, and Health Connect on your phone)'],
  ['the support contact on our App Store page', 'the support contact on our Google Play page'],
];
function privacyForAndroid(s: { h: string; p: string }): { h: string; p: string } {
  const fixed = ANDROID_SECTIONS[s.h];
  if (fixed) return fixed;
  let p = s.p;
  for (const [from, to] of ANDROID_WORDS) p = p.split(from).join(to);
  return { h: forAndroid(s.h), p: forAndroid(p) };
}
/** The policy for this phone: iPhone wording on iOS, Android wording on Android. */
export const PRIVACY: { h: string; p: string }[] = isAndroidOS ? PRIVACY_IOS.map(privacyForAndroid) : PRIVACY_IOS;

/**
 * "Erase everything on this phone": deletes every piece of personal data Super Health keeps on the phone,
 * then restarts the app so nothing stays in memory. Returns false if a step failed (the rest still ran).
 *
 * Removes: the whole database file and its encryption key (every health table, kv key and entries row:
 * list, family, memory, graph, readings, logs, emergency card, household, reminders list, settings,
 * cached briefs), the old AsyncStorage copy, saved health photos,
 * scheduled notifications, the pharmacy geofence, the widgets' copy, the Google key and its consent,
 * and the sign-in session. Keeps only the downloaded AI model file, which holds nothing personal.
 */
export async function eraseEverything(): Promise<boolean> {
  let ok = true;
  const step = async (f: () => unknown) => {
    try {
      await f();
    } catch {
      ok = false;
    }
  };

  await step(async () => {
    if (Platform.OS === 'web') return;
    const N = require('expo-notifications') as typeof import('expo-notifications');
    await N.cancelAllScheduledNotificationsAsync();
  });
  await step(async () => {
    const { removePharmacy } = require('@/lib/pharmacy') as typeof import('@/lib/pharmacy');
    await removePharmacy();
  });
  await step(async () => {
    const W = require('@/widgets/widgets') as typeof import('@/widgets/widgets');
    if (!W.widgetsSupported) return;
    W.syncEmergency({ name: '', contact: '', allergies: '', meds: '', conditions: '' });
    W.syncToday({ steps: -1, goal: 7000, streak: 0, refill: '', reminder: '', medsTotal: 0, medsTaken: 0, day: '' });
  });
  await step(clearKey);
  await step(() => resetCloudConsent('google'));
  await step(() => resetCloudConsent('anthropic'));
  await step(() => resetCloudConsent('ollama'));
  // "Let my own cloud AI see sensitive results" goes back to off, in memory too (sensitive-cloud.ts).
  await step(() => setSensitiveToCloud(false, 'person-tap'));
  await step(async () => {
    const { clearAnthropicKey } = require('@/lib/anthropic-ai') as typeof import('@/lib/anthropic-ai');
    await clearAnthropicKey();
  });
  await step(async () => {
    const { clearOllamaKey } = require('@/lib/ollama-ai') as typeof import('@/lib/ollama-ai');
    await clearOllamaKey();
  });
  await step(async () => {
    const { signOut } = require('@/lib/auth') as typeof import('@/lib/auth');
    await signOut();
  });
  // Last, because the steps above may still read settings: delete the database file and its key
  // (crypto-shred), the raw AsyncStorage and saved health photos. The database stays closed until restart.
  await step(async () => {
    if (!(await forgetEverything())) throw new Error('forgetEverything incomplete');
  });
  return ok;
}

/** Start the app fresh after erasing, so no screen keeps old data in memory. */
export async function restartApp() {
  if (Platform.OS === 'web') {
    (globalThis as { location?: { reload: () => void } }).location?.reload();
    return;
  }
  try {
    const Updates = require('expo-updates') as typeof import('expo-updates');
    await Updates.reloadAsync();
  } catch {
    DevSettings.reload();
  }
}

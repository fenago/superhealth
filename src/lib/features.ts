/**
 * The app's features, described for people (Home > Features, More > Features).
 * Each entry says what it does, where the information comes from and what stays private.
 * Add an entry here whenever a new feature ships.
 */
export type Feature = {
  id: string;
  route: string;
  title: string;
  tagline: string;
  icon: string; // emoji shown on the tile
  what: string;
  source: string;
  privacy: string;
  needs: string;
  fullAppOnly?: boolean; // needs the full app, not Expo Go
};

export const FEATURES: Feature[] = [
  {
    id: 'scan',
    route: '/tools/scan',
    title: 'Medicine scanner',
    tagline: 'Scan a box, see what’s in it',
    icon: '💊',
    what: 'Point your camera at the barcode on a medicine or supplement box. Super Health tells you the product name, the active ingredients and their strengths, and whether it is sold over the counter or by prescription. It then shows what Super Health says about it, and you can add it to your medicines in My list with one tap.',
    source: 'Product details come from the FDA’s free public drug database (openFDA, the National Drug Code directory), the same official list of medicines sold in the United States that pharmacies use. You can also type a medicine name instead of scanning.',
    privacy: 'Only the barcode number is sent to the FDA database to look it up. No name, no account and nothing else about you. The camera picture never leaves your phone.',
    needs: 'Camera. Works best on over-the-counter boxes. Pharmacy labels on prescription bottles often use the pharmacy’s own codes.',
  },
  {
    id: 'steps',
    route: '/tools/steps',
    title: 'Step counter',
    tagline: 'Today, this week and your goal',
    icon: '👟',
    what: 'Shows how many steps you’ve walked today and over the last 7 days, with a daily goal you choose. Your phone gives a little buzz when you reach it.',
    source: 'Your iPhone’s built-in motion sensor counts steps all day, even when the app is closed. Goals are based on large studies linking more daily steps with fewer heart problems.',
    privacy: 'Step counts are read from your phone and stay on it.',
    needs: 'Motion & Fitness permission. Simulators and computers have no motion sensor.',
  },
  {
    id: 'reminders',
    route: '/tools/reminders',
    title: 'Reminders',
    tagline: 'Medicines, checkups and habits',
    icon: '⏰',
    what: 'Set reminders to take medicines, check your blood pressure, refill a prescription or go for a walk: every day, every week or one time. If you’ve built your list, it suggests one-time reminders to ask your doctor about the tests on it.',
    source: 'Reminders are scheduled by your phone itself, like an alarm.',
    privacy: 'Reminders are stored and scheduled on your phone. Nothing goes through a server.',
    needs: 'Notifications permission.',
  },
  {
    id: 'nearby',
    route: '/tools/nearby',
    title: 'Care near me',
    tagline: 'Pharmacies, clinics, urgent care',
    icon: '📍',
    what: 'Find the closest pharmacies, urgent care, community health centers with sliding-scale fees, free clinics, dentists, lab test centers and ERs in one tap, plus the official government finders.',
    source: 'Searches open in your phone’s maps app. The health center finder is from HRSA, the U.S. agency that funds community health centers.',
    privacy: 'Your location is only passed to your maps app for the search you tap. It isn’t saved or sent to us.',
    needs: 'Location (optional). Without it, your maps app asks where you are.',
  },
  {
    id: 'health',
    route: '/tools/health',
    title: 'Apple Health',
    tagline: 'Your steps, heart, sleep and blood pressure',
    icon: '❤️',
    what: 'Brings in your steps, heart rate and resting heart rate, last night’s sleep, blood pressure, weight and blood sugar from the Health app, including readings from an Apple Watch or a connected blood pressure cuff. With one tap you can copy your latest blood pressure into My list so your list accounts for it.',
    source: 'Apple Health on your iPhone, which collects data from your phone, watch and connected devices.',
    privacy: 'Super Health only reads, never writes. Health data stays on your phone, is never used for ads and is never sent to us. You choose which types to share and can change it any time in the Health app.',
    needs: 'iPhone with the Health app. Full app only.',
    fullAppOnly: true,
  },
  {
    id: 'voice',
    route: '/build',
    title: 'Voice input',
    tagline: 'Say your medicines instead of typing',
    icon: '🎙️',
    what: 'Tap the microphone next to the medicines box in My list, or in the medicine scanner, and say the names. Super Health types them for you, typos and all handled.',
    source: 'Apple’s speech recognition, done on the phone when your language supports it.',
    privacy: 'When on-device recognition is available, your voice never leaves the phone. Nothing is recorded or saved.',
    needs: 'Microphone and Speech Recognition permission. Full app only.',
    fullAppOnly: true,
  },
  {
    id: 'lock',
    route: '/more',
    title: 'Face ID lock',
    tagline: 'Keep your health info private',
    icon: '🔒',
    what: 'Turn on the lock in More and Super Health asks for Face ID, Touch ID or your passcode when you open it, so someone holding your phone can’t read your list, medicines or health numbers.',
    source: 'Your iPhone’s Face ID or Touch ID.',
    privacy: 'Your face or fingerprint never leaves the phone’s secure chip. Super Health only learns whether the unlock worked.',
    needs: 'Face ID, Touch ID or a passcode set up on your phone.',
  },
  {
    id: 'ask',
    route: '/tools/ask',
    title: 'Ask about my list',
    tagline: 'Chat about your own results',
    icon: '💬',
    what: 'Ask questions in plain words, like “Why is ApoB on my list?” or “What should I ask my doctor about my cholesterol?”. The AI already knows what you put in My list (age, conditions, medicines, lab numbers and your top items), so answers are about you. You can type or use the microphone.',
    source: 'Gemma 4, Google’s free open AI model, running on your phone. Or, if you add your own Google AI key, a larger Gemma or Gemini model you choose. Answers are education, not medical advice, and every answer has a Report button.',
    privacy: 'With the free on-phone AI, the photo and your words never leave your phone. If you add your own Google AI key in AI settings, they are sent to Google to answer, under Google’s terms for your key.',
    needs: 'A one-time 2.6 GB download for the on-phone AI (Wi-Fi recommended), or your own Google AI key. Full app only.',
    fullAppOnly: true,
  },
  {
    id: 'label',
    route: '/tools/label',
    title: 'Medicine label reader',
    tagline: 'Photo of a bottle, directions in plain words',
    icon: '🏷️',
    what: 'Take a photo of the label on a pill bottle or medicine box, including pharmacy labels that the barcode scanner can’t read. Super Health reads the name, strength, directions (like “take 1 tablet by mouth once a day”), warnings, quantity and refills, then explains how to take it in simple words. Add it to your medicines or set a reminder with one tap.',
    source: 'The AI reads the words on the label. The medicine is then matched against Super Health’s own list. Always follow the label and your pharmacist.',
    privacy: 'With the free on-phone AI, the photo and your words never leave your phone. If you add your own Google AI key in AI settings, they are sent to Google to answer, under Google’s terms for your key.',
    needs: 'Camera or photo library, plus the on-phone AI or your own Google AI key. Full app only.',
    fullAppOnly: true,
  },
  {
    id: 'plate',
    route: '/tools/plate',
    title: 'What’s on my plate',
    tagline: 'Snap your meal, see how it fits you',
    icon: '🍽️',
    what: 'Take a photo of your meal. Super Health names the foods and marks each one green, yellow or red for your own conditions, such as salt for high blood pressure, sugar and carbs for diabetes, or saturated fat for cholesterol. It suggests up to three cheap swaps from any grocery store.',
    source: 'The AI looks at the photo and the conditions you chose in My list. It is a helpful guess, not a meal plan or a calorie count.',
    privacy: 'With the free on-phone AI, the photo and your words never leave your phone. If you add your own Google AI key in AI settings, they are sent to Google to answer, under Google’s terms for your key.',
    needs: 'Camera or photo library, plus the on-phone AI or your own Google AI key. Full app only.',
    fullAppOnly: true,
  },
  {
    id: 'labphoto',
    route: '/tools/lab-photo',
    title: 'Lab report reader',
    tagline: 'Photo of your results fills in My list',
    icon: '🧪',
    what: 'Take a photo of your lab results. Super Health finds the numbers it uses (A1c, glucose, LDL, HDL, triglycerides, ApoB, Lp(a), blood pressure, CAC, hs-CRP, testosterone, PSA, vitamin D and eGFR) and shows them to you. Check them against your paper, then save them into My list in one tap.',
    source: 'The AI reads the numbers on your report. Nothing is saved until you confirm.',
    privacy: 'With the free on-phone AI, the photo and your words never leave your phone. If you add your own Google AI key in AI settings, they are sent to Google to answer, under Google’s terms for your key.',
    needs: 'Camera or photo library, plus the on-phone AI or your own Google AI key. Full app only.',
    fullAppOnly: true,
  },
  {
    id: 'aisettings',
    route: '/tools/ai-settings',
    title: 'AI settings and your own key',
    tagline: 'Free on-phone AI, or bigger models with your key',
    icon: '✨',
    what: 'Choose how the AI features work. The free choice downloads Gemma 4 to your phone once and then works with no internet. Or paste your own Google AI Studio key to use larger Gemma models or Gemini models. You pay Google directly for your key’s use, if anything. Super Health never charges you.',
    source: 'Gemma 4 E2B (open model from Google, Apache 2.0 license) for the on-phone AI. Google’s Gemini API for the key option. Get a key at aistudio.google.com.',
    privacy: 'Your key is stored in your phone’s secure keychain and is only sent to Google. Free Google keys may let Google use what you send to improve its products. A paid key does not.',
    needs: 'About 3 GB free space for the on-phone AI, or a Google AI Studio key. Full app only.',
    fullAppOnly: true,
  },
];

export const getFeature = (id: string) => FEATURES.find((f) => f.id === id);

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
];

export const getFeature = (id: string) => FEATURES.find((f) => f.id === id);

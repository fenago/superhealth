/**
 * Public keys for outside services. These are designed to ship inside apps (they are not secrets):
 * the Supabase URL and publishable key are protected by row level security, and the RevenueCat
 * keys can only read offerings and make purchases through Apple or Google.
 * Never put a Supabase secret/service key or a RevenueCat secret key (sk_...) here.
 *
 * Empty = that feature stays switched off, and the app works without an account.
 */
export const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL || 'https://ygdswggaxtyzlcscgdrf.supabase.co';
export const SUPABASE_KEY = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_2KXbzL0r9TOlPWKFsRNj8g_VnfKCXHV';

export const REVENUECAT_IOS_KEY = process.env.EXPO_PUBLIC_RC_IOS_KEY ?? '';
export const REVENUECAT_ANDROID_KEY = process.env.EXPO_PUBLIC_RC_ANDROID_KEY ?? '';

/** The RevenueCat entitlement that unlocks Super Health Plus. */
export const PLUS_ENTITLEMENT = 'plus';

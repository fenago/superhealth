/* eslint-disable @typescript-eslint/no-require-imports */
import AsyncStorage from '@/lib/store';
import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';

import { SUPABASE_KEY, SUPABASE_URL } from '@/lib/config';
import { plusLogIn, plusLogOut } from '@/lib/plus';

/**
 * Optional sign-in, through Supabase. Super Health works fully without an account; signing in only
 * lets a plan and (later) a backup follow the person to a new phone. Off until config has keys.
 */
export const authAvailable = !!SUPABASE_URL && !!SUPABASE_KEY;
export const REDIRECT = 'superhealth://auth';
const LAST = 'hsl-auth-last';
export type Method = 'apple' | 'google' | 'email';

let client: SupabaseClient | null = null;
function sb(): SupabaseClient | null {
  if (!authAvailable) return null;
  if (client) return client;
  if (Platform.OS !== 'web') require('expo-sqlite/localStorage/install');
  const { createClient } = require('@supabase/supabase-js');
  client = createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: {
      storage: (globalThis as any).localStorage,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
      flowType: 'pkce',
    },
  });
  return client;
}

type State = { ready: boolean; session: Session | null };
let state: State = { ready: !authAvailable, session: null };
const subs = new Set<() => void>();
const set = (p: Partial<State>) => {
  state = { ...state, ...p };
  subs.forEach((f) => f());
};

let started = false;
/** Call once at app start. Restores a saved sign-in and keeps it fresh while the app is open. */
export function initAuth() {
  const c = sb();
  if (!c || started) return;
  started = true;
  c.auth.getSession().then(({ data }) => {
    set({ ready: true, session: data.session });
    if (data.session) plusLogIn(data.session.user.id);
  });
  c.auth.onAuthStateChange((_e, session) => set({ ready: true, session }));
  if (Platform.OS !== 'web') {
    AppState.addEventListener('change', (s) => (s === 'active' ? c.auth.startAutoRefresh() : c.auth.stopAutoRefresh()));
  }
}

/** The current sign-in outside React (null when signed out). Used by Super Health AI (ai-cloud.ts). */
export const authSession = () => state.session;

export function useAuth() {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => state,
  );
}

async function done(method: Method, session: Session | null) {
  if (!session) return;
  await AsyncStorage.setItem(LAST, method);
  set({ session });
  await plusLogIn(session.user.id);
}

export const lastMethod = async () => (await AsyncStorage.getItem(LAST)) as Method | null;

async function appleNative(): Promise<boolean> {
  try {
    return await require('expo-apple-authentication').isAvailableAsync();
  } catch {
    return false;
  }
}

/**
 * Which sign-in ways are switched on in the Supabase dashboard, so we only show buttons that work.
 * On iPhone, Google is shown only when Sign in with Apple is shown too (App Review 4.8).
 */
export async function providers(): Promise<{ apple: boolean; google: boolean; email: boolean }> {
  const off = { apple: false, google: false, email: false };
  if (!authAvailable) return off;
  let p: { apple: boolean; google: boolean; email: boolean };
  try {
    const r = await fetch(`${SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: SUPABASE_KEY } });
    const j = await r.json();
    p = { apple: !!j?.external?.apple, google: !!j?.external?.google, email: !!j?.external?.email };
  } catch {
    p = { apple: Platform.OS === 'ios', google: true, email: true };
  }
  if (Platform.OS === 'ios' && p.google && !(p.apple && (await appleNative()))) p.google = false;
  return p;
}

export async function appleAvailable() {
  if (Platform.OS !== 'ios' || !authAvailable) return false;
  if (!(await providers()).apple) return false;
  return appleNative();
}

/** Sign in with Apple: Apple's own sheet, then Supabase checks Apple's token. */
export async function signInApple() {
  const c = sb();
  if (!c) throw new Error('Sign-in is not set up yet.');
  const Apple = require('expo-apple-authentication');
  const Crypto = require('expo-crypto');
  const raw = Crypto.randomUUID();
  const hashed = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, raw);
  const cred = await Apple.signInAsync({
    requestedScopes: [Apple.AppleAuthenticationScope.FULL_NAME, Apple.AppleAuthenticationScope.EMAIL],
    nonce: hashed,
  });
  if (!cred.identityToken) throw new Error('Apple did not return a sign-in token.');
  const { data, error } = await c.auth.signInWithIdToken({ provider: 'apple', token: cred.identityToken, nonce: raw });
  if (error) throw error;
  const name = [cred.fullName?.givenName, cred.fullName?.familyName].filter(Boolean).join(' ');
  if (name) await c.auth.updateUser({ data: { full_name: name } });
  await done('apple', data.session);
}

/** Google, through a secure browser sheet (works on iPhone and Android). */
export async function signInGoogle() {
  const c = sb();
  if (!c) throw new Error('Sign-in is not set up yet.');
  const WebBrowser = require('expo-web-browser');
  const { data, error } = await c.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: REDIRECT, skipBrowserRedirect: true },
  });
  if (error || !data?.url) throw error ?? new Error('Could not open Google.');
  const r = await WebBrowser.openAuthSessionAsync(data.url, REDIRECT);
  if (r.type !== 'success') return false;
  const code = new URL(r.url).searchParams.get('code');
  if (!code) throw new Error('Google did not finish signing in.');
  if (usedCodes.has(code)) return true;
  usedCodes.add(code);
  const x = await c.auth.exchangeCodeForSession(code);
  if (x.error) throw x.error;
  await done('google', x.data.session);
  return true;
}

/**
 * Email: we send a sign-in link (Supabase's built-in email sends a link, not a code).
 * Tapping it on this phone opens superhealth://auth?code=..., which the /auth screen finishes.
 * It must be opened on the same phone, because the PKCE check key is kept here.
 */
export async function sendEmailLink(email: string) {
  const c = sb();
  if (!c) throw new Error('Sign-in is not set up yet.');
  const { error } = await c.auth.signInWithOtp({ email: email.trim(), options: { shouldCreateUser: true, emailRedirectTo: REDIRECT } });
  if (error) throw error;
}

/** Codes already traded for a session, so a link seen twice (Android can deliver Google's redirect twice) is ignored. */
const usedCodes = new Set<string>();

/**
 * Finish signing in from a superhealth://auth link (the email link, or Google's return on some phones).
 * Returns 'done' when signed in, 'already' when this code was handled or a session exists.
 */
export async function finishFromLink(params: { code?: string; error_description?: string }): Promise<'done' | 'already'> {
  const c = sb();
  if (!c) throw new Error('Sign-in is not set up yet.');
  if (params.error_description) throw new Error(params.error_description.replace(/\+/g, ' '));
  const code = params.code;
  if (!code || usedCodes.has(code)) return 'already';
  usedCodes.add(code);
  const { data: existing } = await c.auth.getSession();
  const x = await c.auth.exchangeCodeForSession(code);
  if (x.error) {
    if (existing.session) return 'already';
    throw new Error('This link has expired or was opened on another phone. Please ask for a new one.');
  }
  await done('email', x.data.session);
  return 'done';
}

export async function signOut() {
  const c = sb();
  if (c) await c.auth.signOut();
  set({ session: null });
  await plusLogOut();
}

/**
 * Apple requires a way to delete the account inside the app. This calls a small server function
 * ("delete-account") that deletes the person's rows and account in Supabase, revokes Sign in with Apple
 * and deletes their RevenueCat customer. Everything on the phone stays theirs.
 */
export async function deleteAccount() {
  const c = sb();
  if (!c) return;
  // Apple asks us to revoke Sign in with Apple when an account is deleted. A fresh code from Apple lets
  // the server do that; if the person cancels, the account is still deleted.
  let apple_authorization_code: string | undefined;
  const u = state.session?.user;
  const isApple = u?.app_metadata?.provider === 'apple' || (u?.identities ?? []).some((i) => i.provider === 'apple');
  if (isApple && Platform.OS === 'ios') {
    try {
      const r = await require('expo-apple-authentication').signInAsync({ requestedScopes: [] });
      apple_authorization_code = r?.authorizationCode ?? undefined;
    } catch {}
  }
  const { error } = await c.functions.invoke('delete-account', { method: 'POST', body: { apple_authorization_code } });
  if (error) throw error;
  await signOut();
}

export function displayName(s: Session | null) {
  const m = s?.user?.user_metadata ?? {};
  return (m.full_name as string) || (m.name as string) || s?.user?.email || 'Signed in';
}

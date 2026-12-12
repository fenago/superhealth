/* eslint-disable @typescript-eslint/no-require-imports */
import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

import { PLUS_ENTITLEMENT, REVENUECAT_ANDROID_KEY, REVENUECAT_IOS_KEY } from '@/lib/config';
import { inExpoGo } from '@/lib/native';

/**
 * Super Health Plus, through RevenueCat (which sits on top of Apple's and Google's own payments).
 * Off until a RevenueCat public key is set in config. Everything that keeps people safe or saves
 * them money stays free; Plus only adds extras.
 */
type State = { on: boolean; ready: boolean; plus: boolean; renews: string | null; trial: boolean };
let state: State = { on: false, ready: false, plus: false, renews: null, trial: false };
const subs = new Set<() => void>();
const set = (p: Partial<State>) => {
  state = { ...state, ...p };
  subs.forEach((f) => f());
};

const key = Platform.select({ ios: REVENUECAT_IOS_KEY, android: REVENUECAT_ANDROID_KEY }) ?? '';
export const plusAvailable = !!key && Platform.OS !== 'web' && !inExpoGo;

function P(): any | null {
  if (!plusAvailable) return null;
  try {
    return require('react-native-purchases').default;
  } catch {
    return null;
  }
}
function UI(): any | null {
  try {
    return require('react-native-purchases-ui').default;
  } catch {
    return null;
  }
}

function apply(info: any) {
  const e = info?.entitlements?.active?.[PLUS_ENTITLEMENT];
  set({ ready: true, plus: !!e, renews: e?.expirationDate ?? null, trial: e?.periodType === 'TRIAL' });
}

let started = false;
/** Call once when the app starts. Safe to call when Plus is off. */
export function initPlus(userId?: string | null) {
  const Purchases = P();
  if (!Purchases || started) return;
  started = true;
  try {
    Purchases.configure({ apiKey: key, appUserID: userId ?? undefined });
    set({ on: true });
    Purchases.addCustomerInfoUpdateListener(apply);
    Purchases.getCustomerInfo().then(apply).catch(() => set({ ready: true }));
  } catch {
    set({ on: false, ready: true });
  }
}

/** Signed in: the plan follows the person to any phone. */
export async function plusLogIn(userId: string) {
  const Purchases = P();
  if (!Purchases || !state.on) return;
  try {
    const r = await Purchases.logIn(userId);
    apply(r.customerInfo);
  } catch {}
}

export async function plusLogOut() {
  const Purchases = P();
  if (!Purchases || !state.on) return;
  try {
    apply(await Purchases.logOut());
  } catch {}
}

/** Shows the paywall designed in the RevenueCat dashboard. Returns true if they bought or restored. */
export async function showPaywall(): Promise<boolean> {
  const ui = UI();
  if (!ui || !state.on) return false;
  const r = await ui.presentPaywall({ displayCloseButton: true });
  return r === 'PURCHASED' || r === 'RESTORED';
}

export async function restorePlus(): Promise<boolean> {
  const Purchases = P();
  if (!Purchases || !state.on) return false;
  const info = await Purchases.restorePurchases();
  apply(info);
  return !!info?.entitlements?.active?.[PLUS_ENTITLEMENT];
}

/** Apple's / Google's own screen to change or cancel the plan. */
export async function managePlus() {
  const ui = UI();
  if (ui?.presentCustomerCenter && state.on) return ui.presentCustomerCenter();
}

export function usePlus() {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => state,
  );
}

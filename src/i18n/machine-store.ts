/**
 * In-memory machine translations for the language in use ('area.key' → text), filled by
 * src/lib/i18n-runtime.ts from the on-phone cache. translate() reads it; useT() re-renders when it changes.
 * No React Native imports, so scripts can use translate().
 */
let lang = '';
let strings: Record<string, string> = {};
let version = 0;
const listeners = new Set<() => void>();

export function setMachineStrings(l: string, s: Record<string, string>) {
  lang = l;
  strings = s;
  version++;
  listeners.forEach((f) => f());
}
export function machineString(l: string, key: string): string | undefined {
  return l === lang ? strings[key] : undefined;
}
export const machineVersion = () => version;
export function subscribeMachine(f: () => void) {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
}

/**
 * Sign-in links come back as superhealth://auth?code=... (the email link, and Google's return on some
 * phones). Send them to the More > sign-in finish screen instead of an unknown top-level route.
 * Every other link passes through unchanged.
 */
export function redirectSystemPath({ path }: { path: string; initial: boolean }) {
  try {
    // A PDF or Word file opened with Super Health (Share > Super Health on iPhone, Open with on Android):
    // the phone hands over a file:// or content:// address. It goes to Add lab results, which reads it.
    if (/^(file|content):\/\//i.test(path)) return `/tools/lab-photo?open=${encodeURIComponent(path)}`;
    const m = path.match(/^(?:superhealth:\/\/)?\/?auth\/?(\?.*)?$/i);
    if (m) return `/more/auth${m[1] ?? ''}`;
    return path;
  } catch {
    return path;
  }
}

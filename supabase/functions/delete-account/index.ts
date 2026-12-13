// Deletes the signed-in person's account. Apple requires in-app account deletion, and apps that offer
// Sign in with Apple must also revoke the person's Apple tokens.
//
// The app calls this with the person's own access token; we look up who they are from that token and
// act only on that user. Every secret lives in Edge Function secrets, never in the app:
//
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY   set by Supabase automatically
//   USER_TABLES          optional. Public tables holding a user's rows, as "table:column" pairs separated by
//                        commas, e.g. "backups:user_id,feedback:user_id". Rows are deleted before the account.
//                        Tables that reference auth.users with ON DELETE CASCADE are cleaned up anyway.
//   APPLE_TEAM_ID, APPLE_KEY_ID, APPLE_PRIVATE_KEY (the .p8 file's text), APPLE_CLIENT_ID (the bundle id,
//                        com.drlee.superhealth)   for Sign in with Apple token revocation
//   REVENUECAT_SECRET    a RevenueCat secret API key (sk_...), to delete the RevenueCat customer
//
// Any step whose secrets are missing is skipped and reported in the response, so deletion still works.
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

type Step = 'done' | 'skipped' | 'failed';

// ---------- Sign in with Apple ----------

const b64url = (data: Uint8Array | string) => {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

/** Apple's client secret: a short-lived ES256 JWT signed with the team's Sign in with Apple key. */
async function appleClientSecret(teamId: string, keyId: string, clientId: string, p8: string): Promise<string> {
  const pem = p8.replace(/\\n/g, '\n').replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '').replace(/\s+/g, '');
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: 'ES256', kid: keyId }));
  const body = b64url(JSON.stringify({ iss: teamId, iat: now, exp: now + 300, aud: 'https://appleid.apple.com', sub: clientId }));
  // Web Crypto returns the raw r||s signature, which is what JWS ES256 expects.
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(`${head}.${body}`)));
  return `${head}.${body}.${b64url(sig)}`;
}

/**
 * Revoke the person's Apple tokens. The app sends a fresh authorization code from Apple (it asks Apple
 * once more when the person deletes); we trade it for a refresh token and revoke that.
 */
async function revokeApple(code: string | undefined, isApple: boolean): Promise<Step> {
  if (!isApple) return 'skipped';
  const teamId = Deno.env.get('APPLE_TEAM_ID');
  const keyId = Deno.env.get('APPLE_KEY_ID');
  const p8 = Deno.env.get('APPLE_PRIVATE_KEY');
  const clientId = Deno.env.get('APPLE_CLIENT_ID');
  if (!teamId || !keyId || !p8 || !clientId || !code) return 'skipped';
  try {
    const secret = await appleClientSecret(teamId, keyId, clientId, p8);
    const tok = await fetch('https://appleid.apple.com/auth/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: clientId, client_secret: secret, code, grant_type: 'authorization_code' }),
    });
    const t = await tok.json().catch(() => ({}));
    const token: string | undefined = t.refresh_token ?? t.access_token;
    if (!tok.ok || !token) return 'failed';
    const rev = await fetch('https://appleid.apple.com/auth/revoke', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: clientId, client_secret: secret, token, token_type_hint: t.refresh_token ? 'refresh_token' : 'access_token' }),
    });
    return rev.ok ? 'done' : 'failed';
  } catch {
    return 'failed';
  }
}

// ---------- RevenueCat ----------

/** The RevenueCat app user id is the Supabase user id (see plusLogIn in src/lib/plus.ts). */
async function deleteRevenueCat(userId: string): Promise<Step> {
  const secret = Deno.env.get('REVENUECAT_SECRET');
  if (!secret) return 'skipped';
  try {
    const r = await fetch(`https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(userId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${secret}` },
    });
    // 404: RevenueCat never saw this person, which is fine.
    return r.ok || r.status === 404 ? 'done' : 'failed';
  } catch {
    return 'failed';
  }
}

// ---------- The person's rows ----------

function userTables(): { table: string; column: string }[] {
  return (Deno.env.get('USER_TABLES') ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean)
    .map((x) => {
      const [table, column = 'user_id'] = x.split(':').map((s) => s.trim());
      return { table, column };
    })
    .filter((x) => /^[a-z_][a-z0-9_]*$/i.test(x.table) && /^[a-z_][a-z0-9_]*$/i.test(x.column));
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
  if (!token) return json({ error: 'Not signed in' }, 401);

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data, error } = await admin.auth.getUser(token);
  if (error || !data.user) return json({ error: 'Not signed in' }, 401);
  const user = data.user;

  const body = await req.json().catch(() => ({}));
  const appleCode = typeof body?.apple_authorization_code === 'string' ? body.apple_authorization_code : undefined;
  const isApple = user.app_metadata?.provider === 'apple' || (user.identities ?? []).some((i) => i.provider === 'apple');

  // 1. Outside services first, while we still know who the person is. Failures here don't block deletion.
  const [apple, revenuecat] = await Promise.all([revokeApple(appleCode, isApple), deleteRevenueCat(user.id)]);

  // 2. The person's rows in our own tables.
  const rows: Record<string, Step> = {};
  for (const { table, column } of userTables()) {
    const { error: e } = await admin.from(table).delete().eq(column, user.id);
    rows[table] = e ? 'failed' : 'done';
  }
  if (Object.values(rows).includes('failed')) return json({ error: 'Could not delete your data', rows }, 500);

  // 3. The account itself (tables that reference auth.users with ON DELETE CASCADE go with it).
  const { error: delError } = await admin.auth.admin.deleteUser(user.id);
  if (delError) return json({ error: 'Could not delete account' }, 500);

  return json({ deleted: true, apple, revenuecat, rows });
});

/* eslint-disable @typescript-eslint/no-require-imports */
import Constants from 'expo-constants';

/**
 * Hands a problem report to the person's own email (picture and check log attached), or, with no email set up, to the
 * share sheet as one file. The app itself sends nothing.
 */
export type Problem = { id: string; text: string; details: string; picture: string | null; log: string | null };

/** Where reports go (app.json, extra.supportEmail). Empty: the person fills in the address. */
const supportEmail = () => ((Constants.expoConfig?.extra as { supportEmail?: string } | undefined)?.supportEmail ?? '').trim();

export async function sendProblem(p: Problem, mail: boolean): Promise<'sent' | 'shared' | 'cancelled'> {
  if (mail) {
    const M = require('expo-mail-composer') as typeof import('expo-mail-composer');
    const to = supportEmail();
    const r = await M.composeAsync({
      recipients: to ? [to] : [],
      subject: `Super Health problem ${p.id}`,
      body: `${p.text || '(no note)'}\n\n----\n${p.details}`,
      attachments: [p.picture, p.log].filter((x): x is string => !!x),
    });
    // Android can't say whether it was sent.
    return r.status === M.MailComposerStatus.CANCELLED ? 'cancelled' : r.status === M.MailComposerStatus.SENT ? 'sent' : 'shared';
  }
  const { File, Paths } = require('expo-file-system') as typeof import('expo-file-system');
  const Sharing = require('expo-sharing') as typeof import('expo-sharing');
  if (!(await Sharing.isAvailableAsync())) throw new Error('sharing unavailable');
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const img = p.picture ? `<img style="max-width:420px" src="data:image/jpeg;base64,${await new File(p.picture).base64()}">` : '';
  const log = p.log ? `<h2>Check log</h2><pre style="white-space:pre-wrap">${esc(await new File(p.log).text())}</pre>` : '';
  const file = new File(Paths.cache, `superhealth-problem-${p.id}.html`);
  file.create({ overwrite: true });
  file.write(`<!doctype html><meta charset="utf-8"><title>${p.id}</title><h1>Super Health problem ${p.id}</h1><p style="white-space:pre-wrap">${esc(p.text) || '(no note)'}</p><pre style="white-space:pre-wrap">${esc(p.details)}</pre>${img}${log}`);
  try {
    await Sharing.shareAsync(file.uri, { mimeType: 'text/html', UTI: 'public.html', dialogTitle: `Super Health problem ${p.id}` });
  } finally {
    file.delete();
  }
  return 'shared';
}

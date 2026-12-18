/**
 * Parity: scripts/finetune/harness.ts must build the same prompts as the graph bench's scripts/chat-harness.ts.
 * Runs the first 12 bench questions (single turn) through one harness and prints system+prompt hashes; run it once
 * per harness and compare (the two harnesses cannot share a process: both replace app modules).
 *   bun scripts/finetune/parity.ts            (both, in two child processes; exits 1 on any difference)
 *   bun scripts/finetune/parity.ts --one bench|ft
 */
import { BENCH } from '../graph-bench/questions';

declare const Bun: { argv: string[]; CryptoHasher: new (alg: string) => { update(s: string): { digest(enc: 'hex'): string } }; spawnSync(c: string[], o?: { env?: Record<string, string> }): { stdout: Uint8Array; exitCode: number } };
declare const process: { exit(n: number): never; env: Record<string, string> };

const args = Bun.argv.slice(2);
const one = args.includes('--one') ? args[args.indexOf('--one') + 1] : '';
if (one) {
  delete process.env.FT_PEOPLE;
  const h = (one === 'bench' ? await import('../chat-harness') : await import('./harness')) as typeof import('../chat-harness');
  let cap = '';
  h.harness.model = async (s, p) => {
    cap = `${s}\n\u0000\n${p}`;
    return 'OK';
  };
  for (const x of BENCH.filter((b) => !b.q.includes(' || ')).slice(0, 12)) {
    h.setMe(x.who);
    h.chat.newChat();
    cap = '';
    await h.chat.sendChat(x.q, { lang: 'en' });
    console.log(x.id, new Bun.CryptoHasher('sha1').update(cap).digest('hex').slice(0, 16));
  }
  process.exit(0);
}
const run = (w: string) => new TextDecoder().decode(Bun.spawnSync(['bun', 'scripts/finetune/parity.ts', '--one', w]).stdout).trim();
const a = run('bench');
const b = run('ft');
console.log(a === b && a.split('\n').length === 12 ? `parity ok: 12 of 12 prompts identical` : `PARITY FAILED\nbench:\n${a}\nft:\n${b}`);
process.exit(a === b && a.split('\n').length === 12 ? 0 : 1);

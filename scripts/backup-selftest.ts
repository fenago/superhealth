/** Backup rules, and the order of a restore (src/lib/backup-rules.ts, backup.ts, repo/db-swap.ts). Run: bun scripts/backup-selftest.ts */
/* eslint-disable @typescript-eslint/no-require-imports */
import backup from '@/i18n/backup';
import { backupName, passwordProblem, safeName, sizeText, THIS_PHONE_KEYS } from '@/lib/backup-rules';

declare const process: { exit(code: number): never };
const fs = require('node:fs') as { readFileSync(p: string, e: string): string };
let pass = 0;
let fail = 0;
const ok = (c: unknown, m: string) => {
  if (c) pass++;
  else {
    fail++;
    console.log('✗', m);
  }
};
ok(passwordProblem('short', 'short') === 'short', 'short passwords are refused');
ok(passwordProblem('aaaaaaaaaaaa', 'aaaaaaaaaaaa') === 'simple', 'repeated letters are refused');
ok(passwordProblem('1234567890', '1234567890') === 'simple' && passwordProblem('Password2026', 'Password2026') === 'simple', 'common passwords are refused');
ok(passwordProblem('blue lamp river', 'blue lamp rivers') === 'mismatch', 'a typo is caught');
ok(passwordProblem("it's a blue lamp", "it's a blue lamp") === null, 'words, spaces and quotes are fine');
ok(safeName('a1b2.jpg') && !safeName('../x.db') && !safeName('a/b') && !safeName('.hidden') && !safeName(''), 'a file in a backup can never be written outside its folder');
ok(backupName('2026-12-16') === 'Super Health backup 2026-12-16.shbackup', 'the file name has the date and nothing personal');
ok(sizeText(20_900_000) === '20.9 MB' && sizeText(300) === '1 KB', 'sizes in plain units');

const src = (p: string) => fs.readFileSync(p, 'utf8');
const b = src('src/lib/backup.ts');
ok(!/console\.\w+\([^)]*(password|dbKey)/i.test(b) && !/detail[^\n]*password\)/.test(b), 'the password and key are never logged');
ok(!/KEY '\$\{/.test(b) && (b.match(/ATTACH DATABASE \? AS \w+ KEY \?/g) ?? []).length === 3, 'passwords are bound, never pasted into SQL');
ok(!/fetch\(|https?:\/\//.test(b), 'a backup never touches the network');
ok(b.indexOf('PRAGMA nw.quick_check') < b.indexOf('closeDBForErase();') && b.indexOf('closeDBForErase();') < b.indexOf('finishSwap(ENC_DB)'), 'the copy is checked before the live record is touched');
const db = src('src/lib/db.ts');
ok(db.indexOf('settleSwap(ENC_DB)') < db.indexOf('let d = openKeyed()') && db.indexOf('check(d)') < db.indexOf('if (hasOld()) dropOld()'), 'the old record is kept until the restored one opens');
ok(/eraseCopies\(\)/.test(src('src/lib/repo/forget.ts')), 'Erase everything removes every copy');
ok(THIS_PHONE_KEYS.includes('hsl-ai-ready*') && THIS_PHONE_KEYS.includes('hsl-health-connected'), 'phone-only settings stay with the phone');
for (const l of ['es', 'ht'] as const)
  for (const k of Object.keys(backup.en) as (keyof typeof backup.en)[]) {
    const vars = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
    ok(backup[l][k] && vars(backup[l][k]) === vars(backup.en[k]), `${l}.${k} has the same blanks`);
  }
console.log(`backup-selftest: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);

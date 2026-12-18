// @ts-nocheck -- a bun script: checked by running it, not by the app's tsc.
/**
 * Run right before every store build: sets the version people see for the build about to be made.
 * Build 54 is 2.0.0, build 55 is 2.0.1, build 56 is 2.0.2… (`eas build` raises the build number itself.)
 * Run: bun scripts/next-version.ts        Check only: bun scripts/next-version.ts --check
 */
import { readFileSync, writeFileSync } from 'node:fs';

const file = 'app.json'; // run from the project folder
const text = readFileSync(file, 'utf8');
const { version, ios } = JSON.parse(text).expo;
const built = Number(ios.buildNumber);
const want = (build: number) => `2.0.${build - 54}`;
if (process.argv.includes('--check')) {
  // Either ready for the next build, or just built.
  const ok = version === want(built + 1) || version === want(built);
  console.log(ok ? `✓ version ${version}, last build ${built}` : `✗ version ${version} does not fit build ${built}: run bun scripts/next-version.ts`);
  process.exit(ok ? 0 : 1);
}
const next = want(built + 1);
writeFileSync(file, text.replace(/"version": "[^"]+"/, `"version": "${next}"`));
console.log(`Next build: ${next} (${built + 1})`);

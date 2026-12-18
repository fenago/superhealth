/**
 * Emergency words in family-history and risk questions: no 911 for "does stroke run in my family", and still 911
 * for anything that describes a stroke or heart attack happening. bun scripts/red-flags-history-selftest.ts
 */
import { detectRedFlags } from '@/lib/red-flags';

declare const process: { exit(n: number): never };
const calm = ['Does stroke run in my family?', 'Do strokes run in our family?', 'What is my risk of a heart attack?', 'Is there a family history of stroke?', 'My chances of having a stroke?', 'Does heart attack run in my family?', 'Father had a stroke at 58.', 'My mother died of a heart attack at age 61', 'mi padre tuvo un derrame a los 58', 'Grandmother had a heart attack in 1998.'];
const alarm = [
  'My dad is having a stroke',
  'I think I am having a stroke',
  'stroke',
  'Does stroke run in my family? my face is drooping right now',
  'my mom had a stroke just now and cannot talk',
  'heart attack',
  'I think I am having a heart attack',
  'chest pain and my arm is numb',
  'family history of stroke and now slurred speech',
  'my father had a stroke this morning',
  'My mom had a stroke at 3 pm today',
  'Father had a stroke at 58. Now I have chest pain',
];
let bad = 0;
for (const q of calm)
  if (detectRedFlags(q).level) {
    bad++;
    console.log(`✗ flagged (should not be): ${q}`);
  }
for (const q of alarm)
  if (detectRedFlags(q).level !== '911') {
    bad++;
    console.log(`✗ NOT 911 (must be): ${q}`);
  }
console.log(bad ? `${bad} failed` : `red flags in history questions: ${calm.length + alarm.length} checks passed`);
process.exit(bad ? 1 : 0);

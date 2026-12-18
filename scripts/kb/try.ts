import { FIXTURE, TODAY } from '../graph-testset/fixture';
import { buildKb } from '@/lib/kb/build';
import { writeKb } from '@/lib/kb/write';
import { searchKb } from '@/lib/kb/search';
import { bunSql } from './bun-sql';
const person = (FIXTURE.people[0] as any).id;
const t = Date.now();
const kb = buildKb(FIXTURE as never, person);
console.log('build ms', Date.now() - t, { sources: kb.sources.length, passages: kb.passages.length, things: kb.things.length, mentions: kb.mentions.length, links: kb.links.length });
console.log(kb.things.map((x) => `${x.kind}:${x.name}[${x.state}]`).join(' | '));
console.log(kb.links.filter((l) => l.rel !== 'mentioned with' && l.rel !== 'about').map((l) => `${l.a.split(':').pop()} -${l.rel}-> ${l.b.split(':').pop()}${l.valid_until ? ' until ' + l.valid_until : ''} (${l.proof.size})`).join('\n'));
const sql = bunSql();
await writeKb(sql, kb);
for (const q of process.argv.slice(2)) {
  const r = await searchKb(sql, { person, question: q, today: TODAY });
  console.log('\nQ:', q, 'covered', r.covered, 'missing', r.missing, 'fixed', r.fixed, 'things', r.things.map((t) => t.name), r.timing.total + 'ms');
  for (const h of r.hits.slice(0, 6)) console.log('  ', h.score.toFixed(4), h.why.join('+'), h.source, '|', h.text.slice(0, 90).replace(/\n/g, ' '));
}

// Self-test for "Arrange My Care" (src/lib/my-care-layout.ts). Run: bun scripts/my-care-layout-selftest.ts
import { applyLayout, CARE_SECTIONS, DEFAULT_COLLAPSED, moveSection, parseLayout, setSectionCollapsed, setSectionHidden } from '../src/lib/my-care-layout';

declare const process: { exit(code: number): never };
let pass = 0;
let fail = 0;
const ok = (cond: unknown, msg: string) => {
  if (cond) pass++;
  else {
    fail++;
    console.log('FAIL', msg);
  }
};
const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

const D = ['next', 'basics', 'glance', 'meds', 'labs', 'docs'];

// No saved layout: the default order, the default folds, nothing hidden.
let a = applyLayout(D, null);
ok(same(a.order, D) && same(a.visible, D) && a.hidden.length === 0, 'default: order as given, nothing hidden');
ok(same(a.collapsed, DEFAULT_COLLAPSED.filter((x) => D.includes(x))), 'default folds only known sections');
ok(applyLayout(CARE_SECTIONS, null).collapsed.includes('record'), 'the full record starts folded');
ok(CARE_SECTIONS.indexOf('basics') <= 2, 'Your basics sits near the top by default');

// A saved order is kept.
a = applyLayout(D, { order: ['meds', 'next', 'basics', 'glance', 'labs', 'docs'], collapsed: [], hidden: [] });
ok(a.order[0] === 'meds', 'saved order: medicines first');

// New sections slot in at their default spot (after the nearest earlier one the person placed).
a = applyLayout([...D.slice(0, 4), 'supps', ...D.slice(4)], { order: ['meds', 'next', 'basics', 'glance', 'labs', 'docs'], collapsed: [], hidden: [] });
ok(same(a.order, ['meds', 'supps', 'next', 'basics', 'glance', 'labs', 'docs']), `new section goes right after its default neighbor (got ${a.order})`);
a = applyLayout(['tips', ...D], { order: D, collapsed: [], hidden: [] });
ok(a.order[0] === 'tips', 'a new first section stays first');

// Unknown ids are dropped (a section removed in a later build), duplicates too.
a = applyLayout(D, { order: ['gone', 'meds', 'meds', ...D], collapsed: ['gone', 'labs'], hidden: ['gone', 'docs'] });
ok(!a.order.includes('gone') && a.order.length === D.length, 'unknown and duplicate ids dropped from order');
ok(same(a.collapsed, ['labs']) && same(a.hidden, ['docs']), 'unknown ids dropped from folds and hidden');
ok(!a.visible.includes('docs'), 'hidden sections are not drawn');

// Urgent ones: always shown, open, at the top, even if the person hid or folded them.
a = applyLayout(D, { order: ['meds', 'labs', 'docs', 'glance', 'basics', 'next'], collapsed: ['next'], hidden: ['next'] }, ['next']);
ok(a.visible[0] === 'next', 'urgent section forced to the top');
ok(!a.hidden.includes('next') && !a.collapsed.includes('next'), 'urgent section can not be hidden or folded');

// Moves.
let s = moveSection(D, null, 'meds', 'top');
ok(applyLayout(D, s).order[0] === 'meds', 'move to top');
s = moveSection(D, s, 'meds', 'down');
ok(applyLayout(D, s).order[1] === 'meds', 'move down one');
s = moveSection(D, s, 'meds', 'up');
ok(applyLayout(D, s).order[0] === 'meds', 'move up one');
s = moveSection(D, s, 'meds', 'up');
ok(applyLayout(D, s).order[0] === 'meds', 'up at the top stays put');
s = moveSection(D, s, 'next', 'bottom');
ok(applyLayout(D, s).order.at(-1) === 'next', 'move to bottom');
ok(same(applyLayout(D, moveSection(D, null, 'nope', 'top')).order, D), 'moving an unknown id changes nothing');
ok(same(applyLayout(D, moveSection(D, null, 'next', 'top')).order, D), 'move to top on the first section changes nothing');
s = moveSection(D, null, 'docs', 'top');
ok(same(applyLayout(D, s).order, ['docs', 'next', 'basics', 'glance', 'meds', 'labs']), 'move to top from the bottom keeps the rest in order');
a = applyLayout(D, s, ['next']);
ok(a.visible[0] === 'next' && a.visible[1] === 'docs', 'an urgent section stays above one moved to the top');

// Hide / show and fold / open.
s = setSectionHidden(D, null, 'docs', true);
ok(same(applyLayout(D, s).hidden, ['docs']), 'hide documents');
s = setSectionHidden(D, s, 'docs', false);
ok(applyLayout(D, s).hidden.length === 0, 'show documents again');
s = setSectionCollapsed(D, null, 'labs', true);
ok(applyLayout(D, s).collapsed.includes('labs'), 'fold labs');
s = setSectionCollapsed(D, s, 'labs', false);
ok(!applyLayout(D, s).collapsed.includes('labs'), 'open labs');

// Saved values.
ok(parseLayout(null) === null && parseLayout('nope') === null && parseLayout('{"order":3}') === null, 'malformed saved value → default');
const round = parseLayout(JSON.stringify({ order: ['meds', 1], collapsed: [], hidden: ['docs'] }));
ok(!!round && same(round.order, ['meds']) && same(round.hidden, ['docs']), 'saved value round-trips, non-strings dropped');

console.log(`my-care-layout selftest: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);

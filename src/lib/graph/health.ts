/**
 * Graph health numbers (shown on "Check my graph"): how much of the person's graph can be trusted and matched.
 *
 * - sourced: records that say where they came from (a file, a chat, a photo, the person or their health app).
 * - coded: records that could have a standard code (medicines, labs, readings, conditions, vaccines, doctors) and do.
 * - unlinked: records in the graph with no link to anything.
 * - duplicates: "same thing twice?" questions waiting for the person.
 * - negatives: "no" answers kept as facts (none, not mine, different, rejected).
 *
 * Pure (counts in, numbers out): the counts come from repo/graph-health.ts; scripts/graph-health-selftest.ts.
 */
export type GraphHealthCounts = {
  records: number;
  sourced: number;
  codable: number;
  coded: number;
  graphRecords: number;
  unlinked: number;
  duplicates: number;
  negatives: number;
};
export type GraphHealth = GraphHealthCounts & {
  /** Whole percents, or null when there is nothing to count. */
  sourcedPct: number | null;
  codedPct: number | null;
  /** 'ok' | 'look' (worth a look) for each line, for the screen's color. */
  level: { sourced: 'ok' | 'look'; coded: 'ok' | 'look'; unlinked: 'ok' | 'look'; duplicates: 'ok' | 'look' };
};

const pct = (a: number, b: number) => (b > 0 ? Math.round((100 * Math.min(a, b)) / b) : null);
const n = (x: unknown) => (Number.isFinite(Number(x)) && Number(x) > 0 ? Math.floor(Number(x)) : 0);

export function graphHealth(c: Partial<GraphHealthCounts>): GraphHealth {
  const k: GraphHealthCounts = {
    records: n(c.records),
    sourced: n(c.sourced),
    codable: n(c.codable),
    coded: n(c.coded),
    graphRecords: n(c.graphRecords),
    unlinked: n(c.unlinked),
    duplicates: n(c.duplicates),
    negatives: n(c.negatives),
  };
  const sourcedPct = pct(k.sourced, k.records);
  const codedPct = pct(k.coded, k.codable);
  return {
    ...k,
    sourced: Math.min(k.sourced, k.records),
    coded: Math.min(k.coded, k.codable),
    sourcedPct,
    codedPct,
    level: {
      sourced: sourcedPct == null || sourcedPct >= 90 ? 'ok' : 'look',
      // Many everyday names have no code in the bundled lists; half coded is normal.
      coded: codedPct == null || codedPct >= 50 ? 'ok' : 'look',
      unlinked: k.graphRecords === 0 || k.unlinked / k.graphRecords <= 0.1 ? 'ok' : 'look',
      duplicates: k.duplicates === 0 ? 'ok' : 'look',
    },
  };
}

/**
 * Props the health schema marks `indexed` (the only ones a query may filter on), plus `status` (a record's
 * confirmed / suggested state, filtered by the screens). Each gets an expression index in store.ensure.
 */
import { HEALTH_SCHEMA } from './schema';

let memo: string[] | null = null;
export function healthIndexedProps(): string[] {
  if (memo) return memo;
  const out = new Set<string>(['status']);
  for (const k of Object.values(HEALTH_SCHEMA.kinds)) for (const [name, p] of Object.entries(k.props ?? {})) if (p.indexed) out.add(name);
  return (memo = [...out].sort());
}

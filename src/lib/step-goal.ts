import { dbAvailable } from '@/lib/db';
import { DEFAULT_STEP_GOAL, isStepGoalFact, stepGoalOf, stepGoalText, stepGoalToCopy } from '@/lib/profile-graph-rows';
import AsyncStorage from '@/lib/store';

/**
 * The daily step goal (Steps tool, walking badges). On a phone it is a goal fact for "me" (the phone's steps
 * are mine), so it is part of the person's picture in the graph (graph-coverage G13). The kv key is the web
 * build's stand-in and the source of a one-time copy (flag MOVED; the 7000 default is not copied).
 */
const KEY = 'hsl-step-goal';
const MOVED = 'hsl-step-goal-graph';
type Repo = typeof import('@/lib/repo');
const repoNow = (): Repo | null =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  dbAvailable ? (require('@/lib/repo') as Repo) : null;

async function moveOnce(repo: Repo) {
  if (await AsyncStorage.getItem(MOVED)) return;
  const n = stepGoalToCopy(await AsyncStorage.getItem(KEY));
  if (n && stepGoalOf(await repo.facts.list('me')) === undefined) {
    await repo.people.ensureMe();
    await repo.facts.add('me', { kind: 'goal', text: stepGoalText(n), status: 'confirmed', source: 'migrated' });
  }
  await AsyncStorage.removeItem(KEY);
  await AsyncStorage.setItem(MOVED, '1');
}

export async function loadStepGoal(): Promise<number> {
  try {
    const repo = repoNow();
    if (!repo) return parseInt((await AsyncStorage.getItem(KEY)) ?? '', 10) || DEFAULT_STEP_GOAL;
    await moveOnce(repo);
    return stepGoalOf(await repo.facts.list('me')) ?? DEFAULT_STEP_GOAL;
  } catch {
    return DEFAULT_STEP_GOAL;
  }
}

/** One goal at a time: the new goal fact replaces the old one (soft delete, undoable). */
export async function saveStepGoal(n: number): Promise<void> {
  const repo = repoNow();
  if (!repo) return AsyncStorage.setItem(KEY, String(n));
  await moveOnce(repo);
  const have = (await repo.facts.list('me')).filter(isStepGoalFact);
  if (have.length === 1 && stepGoalOf(have) === n) return;
  for (const f of have) await repo.facts.remove(f.id);
  await repo.people.ensureMe();
  await repo.facts.add('me', { kind: 'goal', text: stepGoalText(n), status: 'confirmed', source: 'typed' });
}

import { Stack } from 'expo-router';

import { toolName } from '@/components/feature-ui';
import type { TFn } from '@/i18n';
import { FEATURES } from '@/lib/features';
import type { Lang } from '@/lib/i18n';
import { promiseName } from '@/lib/promises';

// One header title per tool screen, from features.ts (first feature that owns the route).
const TOOL_SCREENS = FEATURES.filter((f) => /^\/tools\/[\w-]+$/.test(f.route)).filter((f, i, all) => all.findIndex((x) => x.route === f.route) === i);

/**
 * Screens every tab can open on top of itself (src/app/(home,you,map,more,ask)/): the tools, the three hubs and each
 * part of My Care. They open in the tab the person is in, so Back returns to where they were: a check opened from My
 * Care goes back to My Care, not to Home.
 */
export function sharedScreens(t: TFn, lang: Lang) {
  const titles: [string, string][] = [
    ['doctor', promiseName('doctor', lang)],
    ['medicine', promiseName('medicine', lang)],
    ['labs', promiseName('labs', lang)],
    ['need/[id]', ''],
    ['feature/[id]', ''],
    ['tools/index', t('tools.toolsTitle')],
    ['tools/updates', t('tools.updates')],
    ['tools/admin', t('tools.admin')],
    ...TOOL_SCREENS.map((f): [string, string] => [f.route.slice(1), toolName(f, lang)]),
    ['you/[kind]', ''],
    ['you/tell', t('you.tellBtn')],
    ['you/visit', t('you.visitHeader')],
    ['you/care-team', t('care.careTeam')],
    ['you/doctor/[id]', ''],
    ['you/doctor-add', t('care.addDoctor')],
    ['you/request-labs', t('care.reqTitle')],
    ['you/checkin', t('care.ciTitle')],
    ['you/profile', t('care.profileTitle')],
    ['you/premium-search', t('care.premium')],
    ['you/web-research', t('webres.title')],
    ['you/find-specialist', t('care.fsTitle')],
    ['you/source/[id]', t('care.sourceTitle')],
  ];
  return titles.map(([name, title]) => <Stack.Screen key={name} name={name} options={{ title }} />);
}

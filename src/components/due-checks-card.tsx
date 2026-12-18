import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';

import { Icon } from '@/components/calm';
import { PressableScale } from '@/components/glass';
import { Frost, OnScene, sceneShadow } from '@/components/scene';
import { useT, type MessageKey } from '@/i18n';
import type { DueCheck } from '@/lib/due-checks';
import { checksLater, loadDueChecks } from '@/lib/due-checks-load';
import { useLang } from '@/lib/i18n';
import { intlLocale } from '@/lib/languages';
import { useStart } from '@/lib/onboarding';
import { usePeople } from '@/lib/people';

const SF: Record<string, string> = { weight: 'scalemass', pulse: 'heart.fill', bp: 'heart.text.square', breathing: 'lungs.fill', lung: 'lungs.fill', gait: 'figure.walk', sitstand: 'figure.walk', vision: 'eye', hearing: 'ear' };
/** What the row asks for: its own words, or "Do this check again: <name>". */
export const checkTitle = (t: (k: MessageKey, v?: Record<string, string | number>) => string, id: string) =>
  ['weight', 'pulse', 'bp'].includes(id) ? t(`home.due_${id}` as MessageKey) : t('home.dueAgain', { name: t(`tools.n_${id}` as MessageKey) });

/**
 * Home: "Time for a quick check". The check most worth doing, with when it was last done; up to two more open under it.
 * `skip`: the check "Your next step" is already asking for.
 */
export function DueChecksCard({ skip }: { skip?: string }) {
  const t = useT();
  const { lang } = useLang();
  const start = useStart();
  const { active } = usePeople();
  const [due, setList] = useState<DueCheck[]>([]);
  const [all, setAll] = useState(false);
  const list = due.filter((x) => x.id !== skip);
  // Read again each time Home comes back into view, so a check just done is gone.
  useFocusEffect(
    useCallback(() => {
      let live = true;
      loadDueChecks(active)
        .then((x) => live && setList(x))
        .catch(() => live && setList([]));
      return () => {
        live = false;
      };
    }, [active]),
  );
  if (!start.loaded || !start.done || !list.length) return null;
  const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(intlLocale(lang), { month: 'short', day: 'numeric', ...(d.slice(0, 4) === String(new Date().getFullYear()) ? {} : { year: 'numeric' }) });
  return (
    <Frost radius={24} style={{ padding: 16 }}>
      <View testID="home-due-checks" style={{ gap: 4 }}>
        <Text accessibilityRole="header" style={{ color: OnScene.text, fontSize: 18, fontWeight: '700', ...sceneShadow }}>
          {t('home.dueTitle')}
        </Text>
        <Text style={{ color: OnScene.soft, fontSize: 15, lineHeight: 21, ...sceneShadow }}>{t('home.dueSub')}</Text>
        {(all ? list : list.slice(0, 1)).map((x) => {
          const title = checkTitle(t, x.id);
          const when = x.last ? t('home.dueLast', { date: day(x.last) }) : t('home.dueNever');
          return (
            <PressableScale key={x.id} testID={`due-${x.id}`} accessibilityRole="button" accessibilityLabel={`${title}. ${when}`} haptic="selection" onPress={() => router.push(x.route as never)} style={{ minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <Icon sf={SF[x.id] ?? 'checklist'} size={20} color={OnScene.text} />
              <View style={{ flex: 1, gap: 1 }}>
                <Text style={{ color: OnScene.text, fontSize: 16, fontWeight: '600', ...sceneShadow }}>{title}</Text>
                <Text style={{ color: OnScene.soft, fontSize: 14, ...sceneShadow }}>{when}</Text>
              </View>
              <Icon sf="chevron.right" size={14} color={OnScene.soft} />
            </PressableScale>
          );
        })}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 24 }}>
        {list.length > 1 ? (
          <PressableScale testID="due-more" accessibilityRole="button" accessibilityState={{ expanded: all }} haptic="selection" onPress={() => setAll((x) => !x)} style={{ minHeight: 44, justifyContent: 'center' }}>
            <Text style={{ color: OnScene.text, fontSize: 15, fontWeight: '600', ...sceneShadow }}>{all ? t('nextstep.less') : t('home.dueMore', { count: list.length - 1 })}</Text>
          </PressableScale>
        ) : null}
        <PressableScale
          testID="due-later"
          accessibilityRole="button"
          accessibilityHint={t('home.dueLaterHint')}
          haptic="selection"
          onPress={() => {
            setList([]);
            checksLater(active).catch(() => {});
          }}
          style={{ minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' }}>
          <Text style={{ color: OnScene.text, fontSize: 15, fontWeight: '600', ...sceneShadow }}>{t('home.dueLater')}</Text>
        </PressableScale>
        </View>
      </View>
    </Frost>
  );
}

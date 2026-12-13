import { router, useFocusEffect } from 'expo-router';

import { loadCareSummary } from '@/lib/use-care';
import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';

import { IconBadge } from '@/components/feature-ui';
import { Icon } from '@/components/calm';
import { GlassCard, PressableScale } from '@/components/glass';
import { Frost, OnScene, sceneShadow } from '@/components/scene';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { buildInsights, hasProfile, topThree } from '@/lib/insights';
import { getNeed, hubTools, type NeedId } from '@/lib/needs';
import { usePeople } from '@/lib/people';
import { loadForm } from '@/lib/profile';
import { describe, loadReminders, upcoming } from '@/lib/reminders';

type Item = { key: string; title: string; sub: string; sf: string; emoji: string; route: string; tint: 'primary' | 'accent' | 'human' | 'danger' };

/**
 * Up to 3 personal suggestions. Everything is read from this phone; nothing is sent anywhere.
 * `scene`: frosted, for Home's moving background. `noAsk`: leave out "Make my health list" (Home asks
 * one profile question at a time instead). Nothing to show: nothing rendered.
 */
export function ForYou({ needs, scene, noAsk }: { needs: NeedId[]; scene?: boolean; noAsk?: boolean }) {
  const c = useTheme();
  const t = useT();
  const [items, setItems] = useState<Item[]>([]);
  const { people, active } = usePeople();
  const person = people.find((p) => p.id === active)!;

  useFocusEffect(
    useCallback(() => {
      let live = true;
      Promise.all([loadForm(active), loadReminders().catch(() => []), loadCareSummary(active).catch(() => null)]).then(([form, rems, care]) => {
        const out: Item[] = [];
        // From the record: the most important care cue (follow-up due, a lab to talk about, no doctor…).
        const cue = care?.cues[0];
        if (cue) {
          const pr = cue.promise;
          out.push({
            key: `cue-${cue.id}`,
            title: t(cue.title, cue.vars),
            sub: t(cue.sub, cue.vars),
            sf: pr === 'medicine' ? 'pills' : pr === 'labs' ? 'drop' : 'stethoscope',
            emoji: pr === 'medicine' ? '💊' : pr === 'labs' ? '🩸' : '🩺',
            route: cue.route,
            tint: cue.tint === 'danger' ? 'danger' : cue.tint === 'accent' ? 'accent' : 'primary',
          });
        }
        // Every ~2 weeks: "6 quick questions to fine-tune your profile".
        if (care?.checkInDue && care.questions.length)
          out.push({ key: 'checkin', title: care.questions.length === 6 ? t('care.ciCard') : t('care.ciCardN', { count: care.questions.length }), sub: t('care.ciCardSub'), sf: 'checklist', emoji: '📝', route: '/you/checkin', tint: 'primary' });
        const next = upcoming(rems)[0];
        if (next) {
          out.push({ key: 'rem', title: t('home.nextReminder', { title: next.title }), sub: describe(next), sf: 'bell', emoji: '⏰', route: '/tools/reminders', tint: 'accent' });
        }
        const empty = !hasProfile(form);
        if (!empty) {
          // Personal picks from the profile come first.
          for (const it of topThree(buildInsights(form).items)) {
            out.push({
              key: `ins-${it.id}`,
              title: it.title,
              sub: it.why,
              sf: it.kind === 'ask' ? 'stethoscope' : it.kind === 'save' ? 'dollarsign.circle' : 'lightbulb',
              emoji: it.kind === 'ask' ? '🩺' : it.kind === 'save' ? '💵' : '💡',
              route: '/tools/insights',
              tint: it.kind === 'ask' ? 'danger' : it.kind === 'save' ? 'accent' : 'primary',
            });
          }
        }
        if (empty && !noAsk) {
          out.push({
            key: 'list',
            title: 'Make my health list',
            sub: 'The tests and habits that matter for you. About 3 minutes.',
            sf: 'checklist',
            emoji: '📝',
            route: '/build',
            tint: 'primary',
          });
        }
        for (const id of needs) {
          const need = getNeed(id);
          const f = need && hubTools(need.id).start;
          if (need && f) out.push({ key: f.id, title: f.title, sub: f.tagline, sf: f.sf ?? need.sf, emoji: f.icon, route: f.route, tint: need.tint });
        }
        if (live) setItems(out.slice(0, 3));
      });
      return () => {
        live = false;
      };
    }, [needs, active, noAsk, t]),
  );

  if (!items.length) return null;
  const heading = person.id === 'me' ? t('home.forYou') : t('home.forName', { name: person.name });
  return (
    <View testID="for-you" style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <Text accessibilityRole="header" style={scene ? { color: OnScene.text, fontSize: 22, fontWeight: '600', ...sceneShadow } : [Type.title3, { color: c.text }]}>
          {heading}
        </Text>
        <PressableScale accessibilityRole="link" haptic="selection" hitSlop={8} onPress={() => router.push('/tools/insights' as never)} style={{ minHeight: 44, justifyContent: 'center' }}>
          <Text style={scene ? { color: OnScene.text, fontSize: 15, fontWeight: '600', ...sceneShadow } : [Type.subheadline, { color: c.link, fontWeight: '600' }]}>{t('home.allPicks')} ›</Text>
        </PressableScale>
      </View>
      {items.map((it) => (
        <PressableScale
          key={it.key}
          testID={`foryou-${it.key}`}
          accessibilityRole="button"
          accessibilityLabel={`${it.title}, ${it.sub}`}
          haptic="selection"
          onPress={() => router.push(it.route as never)}>
          {scene ? (
            <Frost radius={20} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 }}>
              <Icon sf={it.sf} size={20} color={OnScene.text} />
              <View style={{ flex: 1 }}>
                <Text style={{ color: OnScene.text, fontSize: 16, fontWeight: '600', lineHeight: 21 }}>{it.title}</Text>
                <Text style={{ color: OnScene.soft, fontSize: 14, lineHeight: 19 }}>{it.sub}</Text>
              </View>
              <Icon sf="chevron.right" size={14} color={OnScene.soft} />
            </Frost>
          ) : (
            <GlassCard interactive padding={14} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <IconBadge sf={it.sf} emoji={it.emoji} tint={it.tint} size={40} />
              <View style={{ flex: 1 }}>
                <Text style={[Type.headline, { color: c.text }]}>{it.title}</Text>
                <Text style={[Type.footnote, { color: c.textSecondary }]}>{it.sub}</Text>
              </View>
              <Text accessible={false} style={{ color: c.textSecondary, fontSize: 22 }}>
                ›
              </Text>
            </GlassCard>
          )}
        </PressableScale>
      ))}
    </View>
  );
}

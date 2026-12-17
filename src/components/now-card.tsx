import { activeId } from '@/lib/people';
import AsyncStorage from '@/lib/store';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { CalmCard, CalmTile, Icon, useCalm } from '@/components/calm';
import { PressableScale } from '@/components/glass';
import { Frost, OnScene } from '@/components/scene';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import Engine from '@/lib/engine';
import { success } from '@/lib/haptics';
import { findNudges, scheduleMorning, type Nudge } from '@/lib/proactive';
import { loadForm } from '@/lib/profile';
import { upcomingVisits, type Appt } from '@/lib/visit-prep';
import { pillsTakenToday, setPillsTaken } from '@/lib/widget-sync';

type Now = { sf: string; emoji: string; kicker: string; important?: boolean; title: string; body?: string; action: string; onPress: () => void; more?: number };

const today = () => new Date().toISOString().slice(0, 10);
const time = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

const NUDGE_SF: Record<string, string> = {
  '❤️': 'heart.fill',
  '🌡️': 'sun.max.fill',
  '🎙️': 'mic.fill',
  '👟': 'figure.walk',
  '💊': 'pills.fill',
  '📸': 'photo.on.rectangle.angled',
  '🗓️': 'calendar',
  '😷': 'cloud.bolt',
  '🙂': 'pills',
  '🚨': 'cross.case.fill',
  '🚶': 'figure.walk',
  '📋': 'checklist',
  '🧾': 'doc.text.magnifyingglass',
};

/** Kept for other screens: now the frosted calm card. */
export const Panel = CalmCard;

/**
 * The one thing that matters right now. By time of day: a visit coming up, morning pills, the evening
 * check-in. Otherwise the most important heads-up (a refill, a heat warning…). Nothing to do: nothing shown.
 */
export function NowCard({ scene, skip = '' }: { scene?: boolean; /** Starts of the ids of heads-ups another card on the page already shows, joined with "|". */ skip?: string } = {}) {
  const c = useTheme();
  const k = useCalm();
  const t = useT();
  const [now, setNow] = useState<Now | null>(null);
  const [n, setN] = useState(0);

  const load = useCallback(async () => {
    const noticing = findNudges().catch(() => [] as Nudge[]);
    const here = (xs: Nudge[]) => xs.filter((n) => !skip || !skip.split('|').some((id) => n.id.startsWith(id)));
    const show = (top: Nudge, all: Nudge[]) =>
      setNow({
        sf: NUDGE_SF[top.emoji] ?? 'bell',
        emoji: top.emoji,
        kicker: top.urgent ? t('home.nowImportant') : t('home.nowHeadsUp'),
        important: !!top.urgent,
        title: top.title,
        body: top.body,
        action: top.label,
        onPress: () => router.push(top.route as never),
        more: all.length - 1,
      });
    // Something urgent (a very high blood pressure) takes the card, even over a visit, the morning pills or the
    // evening check-in. Those show first, since noticing can take a moment.
    const urgentOver = async () => {
      const all = await noticing;
      scheduleMorning(all).catch(() => {});
      const u = here(all).find((x) => x.urgent);
      if (u) show(u, here(all));
    };
    const h = new Date().getHours();
    const [visits, form, taken, checkins] = await Promise.all([
      upcomingVisits(2).catch(() => [] as Appt[]),
      loadForm().catch(() => null),
      pillsTakenToday().catch(() => 0),
      AsyncStorage.getItem(activeId() === 'me' ? 'hsl-checkins' : `hsl-checkins-${activeId()}`).catch(() => null),
    ]);
    const meds = form?.meds ? Engine.matchMeds(form.meds).found.length || form.meds.split(/[,;\n]/).filter((s) => s.trim()).length : 0;
    const visit = visits.find((v) => v.start - Date.now() < 30 * 3_600_000);
    const checkedIn = (JSON.parse(checkins ?? '[]') as { day: string }[]).some((x) => x.day === today());

    if (visit) {
      const isToday = new Date(visit.start).toDateString() === new Date().toDateString();
      const soon = visit.start - Date.now() < 45 * 60_000;
      setNow({
        sf: 'stethoscope',
        emoji: '🩺',
        kicker: isToday ? t('home.nowToday') : t('home.nowTomorrow'),
        title: t('home.nowVisitAt', { title: visit.title, time: time(visit.start) }),
        body: soon ? t('home.nowVisitSoon') : t('home.nowVisitPrep'),
        action: soon ? t('home.nowTakeNotes') : t('home.nowPrepare'),
        onPress: () => router.push(soon ? '/tools/visit' : { pathname: '/tools/visit-prep', params: { id: visit.id } }),
      });
      return urgentOver();
    }
    if (h >= 5 && h < 12 && meds && !taken) {
      setNow({
        sf: 'pills.fill',
        emoji: '💊',
        kicker: t('home.nowMorning'),
        title: t('home.nowMorningTitle'),
        body: t('home.nowOnList', { n: meds }),
        action: t('home.nowTookThem'),
        onPress: async () => {
          await setPillsTaken(taken + 1);
          success();
          setN((x) => x + 1);
        },
      });
      return urgentOver();
    }
    if (h >= 18 && !checkedIn) {
      setNow({
        sf: 'moon.stars',
        emoji: '🌙',
        kicker: t('home.nowEvening'),
        title: t('home.nowEveningTitle'),
        body: t('home.nowEveningBody'),
        action: t('home.nowCheckIn'),
        onPress: () => router.push('/tools/checkin' as never),
      });
      return urgentOver();
    }
    const nudges = await noticing;
    // Set again at each visit to Home, so the morning notice keeps coming, with what matters now.
    scheduleMorning(nudges).catch(() => {});
    const mine = here(nudges);
    const top = mine.find((x) => x.urgent) ?? mine.find((x) => x.id !== 'interview');
    if (top) return show(top, mine);
    setNow(null);
  }, [t, skip]);

  useFocusEffect(
    useCallback(() => {
      load();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [load, n]),
  );

  if (!now) return null;
  const important = !!now.important;
  if (scene)
    return (
      <Frost radius={24} style={{ padding: 18, gap: 14 }}>
        <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
          <Icon sf={now.sf} size={22} color={important ? '#FFB4AE' : OnScene.text} />
          <View style={{ flex: 1 }}>
            <Text style={{ color: important ? '#FFB4AE' : OnScene.soft, fontSize: 13, fontWeight: '500' }}>{now.kicker}</Text>
            <Text style={{ color: OnScene.text, fontSize: 17, fontWeight: '600', lineHeight: 22 }}>
              {now.title}
            </Text>
          </View>
          {now.more ? (
            <Pressable accessibilityRole="button" accessibilityLabel={t('home.nowMoreLabel', { n: now.more })} hitSlop={14} onPress={() => router.push('/tools/updates' as never)}>
              <Text style={{ color: OnScene.soft, fontSize: 14 }}>+{now.more}</Text>
            </Pressable>
          ) : null}
        </View>
        <PressableScale accessibilityRole="button" haptic="selection" onPress={now.onPress} style={{ backgroundColor: '#FFFFFF', borderRadius: 999, paddingVertical: 13, alignItems: 'center' }}>
          <Text style={{ color: '#1B2033', fontSize: 15, fontWeight: '600' }}>{now.action}</Text>
        </PressableScale>
      </Frost>
    );
  return (
    <CalmCard>
      <View style={{ flexDirection: 'row', gap: 14, alignItems: 'center' }}>
        <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: k.dark ? 'rgba(255,255,255,0.12)' : '#FFFFFF', alignItems: 'center', justifyContent: 'center' }}>
          <Icon sf={now.sf} size={22} color={important ? c.danger : c.accent} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ color: important ? c.danger : k.soft, fontSize: 13, fontWeight: '500', letterSpacing: 0.3 }}>{now.kicker}</Text>
          <Text style={{ color: k.ink, fontSize: 18, fontWeight: '600', lineHeight: 23 }}>{now.title}</Text>
        </View>
      </View>
      {now.body ? (
        <Text style={{ color: k.soft, fontSize: 15, lineHeight: 21 }} numberOfLines={3}>
          {now.body}
        </Text>
      ) : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <PressableScale accessibilityRole="button" haptic="selection" onPress={now.onPress} style={{ backgroundColor: k.dark ? c.primary : k.ink, borderRadius: 999, paddingVertical: 12, paddingHorizontal: 22 }}>
          <Text style={{ color: k.dark ? c.onPrimary : '#FFFFFF', fontSize: 15, fontWeight: '600' }}>{now.action}</Text>
        </PressableScale>
        {now.more ? (
          <Pressable accessibilityRole="button" hitSlop={10} onPress={() => router.push('/tools/updates' as never)}>
            <Text style={{ color: c.link, fontSize: 15, fontWeight: '500' }}>{t('home.nowMore', { n: now.more })}</Text>
          </Pressable>
        ) : null}
      </View>
    </CalmCard>
  );
}

/** Four everyday tools as tall pastel tiles in the brand colors. */
export function QuickTiles() {
  const tr = useT();
  const tiles: { sf: string; title: string; sub: string; route: string; colors: readonly [string, string] }[] = [
    { sf: 'sparkles', title: tr('screens.tileSnap'), sub: tr('screens.tileSnapSub'), route: '/tools/snap', colors: ['#F1EFFF', '#DDD9FF'] },
    { sf: 'pills', title: tr('screens.tilePill'), sub: tr('screens.tilePillSub'), route: '/tools/pill-scan', colors: ['#EAF9FF', '#CDF1FF'] },
    { sf: 'waveform.path.ecg', title: tr('screens.tilePulse'), sub: tr('screens.tilePulseSub'), route: '/tools/pulse', colors: ['#FFF0F7', '#FFD9EC'] },
    { sf: 'cross.case', title: tr('screens.tileEmergency'), sub: tr('screens.tileEmergencySub'), route: '/tools/emergency', colors: ['#FFF3EF', '#FFDDD5'] },
  ];
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
      {tiles.map((t) => (
        <CalmTile key={t.route} title={t.title} sub={t.sub} sf={t.sf} colors={t.colors} onPress={() => router.push(t.route as never)} />
      ))}
    </View>
  );
}

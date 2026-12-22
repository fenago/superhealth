import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';

import { fmt } from '@/components/charts';
import { IconBadge } from '@/components/feature-ui';
import { GlassButton, GlassCard } from '@/components/glass';
import { openLink } from '@/components/rich-text';
import { Muted } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { localeOf } from '@/lib/format';
import { useLang, type Lang } from '@/lib/i18n';
import { labFacts, labPartName } from '@/lib/lab-facts';
import { BIG_THREE, pickLabs, type BigPick, type DuePick, type LabPicks } from '@/lib/lab-picks';
import { labcorpFile } from '@/lib/labcorp-ondemand';
import { usePeople } from '@/lib/people';
import { usePromise } from '@/lib/promises';
import { ymd } from '@/lib/daily-vitals';

// The reasons are written in three languages; others read them in English.
const ruleLang = (l: Lang) => (l === 'es' || l === 'ht' ? l : 'en');
const dateText = (iso: string, lang: Lang) => new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString(localeOf(lang), { month: 'short', day: 'numeric', year: 'numeric' });

function BigCard({ x }: { x: BigPick }) {
  const c = useTheme();
  const t = useT();
  const labs = usePromise('labs');
  const look = BIG_THREE.find((b) => b.id === x.id)!;
  return (
    <GlassCard tint={x.good ? 'accent' : undefined} gap={10} testID={`lab-big-${x.id}`}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <IconBadge sf={look.sf} emoji={look.emoji} tint="accent" size={46} />
        <View style={{ flex: 1 }}>
          <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>{t(`labpick.${x.id}` as MessageKey)}</Text>
          <Text style={[Type.subheadline, { color: labs.accent, fontWeight: '600' }]}>{t(`labpick.${x.id}Sub` as MessageKey)}</Text>
        </View>
      </View>
      {x.good ? (
        <Text style={[Type.subheadline, { color: c.text }]} testID={`lab-good-${x.id}`}>
          <Text style={{ fontWeight: '800', color: labs.accent }}>✓ {t('labpick.good')}. </Text>
          {x.because.join(' ')}
        </Text>
      ) : null}
      {x.ask ? <Text style={[Type.subheadline, { color: c.text }]}>{[...x.because, t('labpick.askFirst')].join(' ')}</Text> : null}
      <Text style={[Type.subheadline, { color: c.textSecondary }]}>{t(`labpick.${x.id}What` as MessageKey)}.</Text>
      <GlassButton testID={`lab-order-${x.id}`} title={t('labpick.order', { price: fmt(x.price, '$') })} size="lg" icon="cart" onPress={() => openLink(x.url)} />
      <Muted>{[x.results ? t('labpick.results', { time: x.results }) : '', x.fastHours ? t('labpick.fast', { hours: x.fastHours }) : t('labcorp.noFast')].filter(Boolean).join(' · ')}</Muted>
    </GlassCard>
  );
}

function DueRow({ d, first }: { d: DuePick; first: boolean }) {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const name = labPartName(d, lang);
  return (
    <View style={{ gap: 8, paddingTop: first ? 0 : 12, borderTopWidth: first ? 0 : 0.5, borderTopColor: c.line }} testID={`lab-due-${d.part}`}>
      <Text style={[Type.headline, { color: c.text }]}>{name}</Text>
      <Text style={[Type.subheadline, { color: c.textSecondary }]}>{[d.because, d.why, d.lastDone ? t('labpick.last', { date: dateText(d.lastDone, lang) }) : ''].filter(Boolean).join(' ')}</Text>
      <GlassButton testID={`lab-due-order-${d.part}`} title={`${d.seller} · ${fmt(d.price, '$')}`} icon="cart" variant="glass" onPress={() => openLink(d.url)} />
    </View>
  );
}

/** The top of every labs screen: what this person is due for, and the three big tests, each one tap from ordering. */
export function LabPicksTop() {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const { active } = usePeople();
  // The three big tests show at once; what the record says is added when it has been read.
  const [p, setP] = useState<LabPicks>(() => pickLabs({ person: {} }, ymd(Date.now()), ruleLang(lang)));
  const [read, setRead] = useState(false);
  useFocusEffect(
    useCallback(() => {
      let live = true;
      labFacts(active)
        .then((f) => {
          if (!live) return;
          setP(pickLabs(f, ymd(Date.now()), ruleLang(lang)));
          setRead(true);
        })
        .catch((e) => console.warn('lab picks', e));
      return () => {
        live = false;
      };
    }, [active, lang]),
  );
  const sum = p.due.reduce((a, d) => a + d.price, 0);
  return (
    <View style={{ gap: 12 }} testID="lab-picks">
      {/* Results in hand come first: someone holding a report wants it read, not another test to buy. */}
      <GlassCard tint="accent" gap={10} testID="lab-explain-card">
        <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>{t('labpick.explainH')}</Text>
        <Text style={[Type.subheadline, { color: c.textSecondary }]}>{t('labpick.explainSub')}</Text>
        <GlassButton testID="lab-have-results" title={t('labpick.explainBtn')} icon="doc.text.viewfinder" size="lg" onPress={() => router.push('/tools/lab-photo')} />
      </GlassCard>
      <View style={{ gap: 2 }}>
        <Text accessibilityRole="header" style={[Type.title2, { color: c.text }]}>{t('labpick.bigH')}</Text>
        <Text style={[Type.subheadline, { color: c.textSecondary }]}>{t('labpick.bigSub')}</Text>
      </View>
      {p.big.map((x) => (
        <BigCard key={x.id} x={x} />
      ))}
      {p.due.length ? (
        <GlassCard gap={12} testID="lab-due">
          <View style={{ gap: 2 }}>
            <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>{t('labpick.dueH')}</Text>
            <Muted>{t('labpick.dueSub')}</Muted>
          </View>
          {p.due.map((d, i) => (
            <DueRow key={d.part} d={d} first={!i} />
          ))}
          {p.due.length > 1 ? <Text style={[Type.subheadline, { color: c.text, fontWeight: '700' }]}>{t('labpick.total', { price: fmt(sum, '$') })}</Text> : null}
        </GlassCard>
      ) : read && p.knows ? (
        <Muted>{t('labpick.noneDue')}</Muted>
      ) : null}
      {read && !p.knows ? <GlassButton testID="lab-add-age" title={t('labpick.addAge')} icon="person.crop.circle.badge.plus" variant="glass" onPress={() => router.push('/build')} /> : null}
      <GlassButton testID="lab-have-results-photo" title={t('labpick.haveResults')} icon="camera" variant="glass" onPress={() => router.push('/tools/lab-photo')} />
      <Muted>{t('labpick.note', { date: dateText(labcorpFile().checked, lang) })}</Muted>
    </View>
  );
}

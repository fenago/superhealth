import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { Text, View } from 'react-native';

import { Icon } from '@/components/calm';
import { PriceCompare } from '@/components/charts';
import { GlassButton, GlassCard } from '@/components/glass';
import { Screen } from '@/components/ui';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';

/**
 * About Super Health (owner request): what the app does, why it matters and what makes it
 * different, shown with visuals rather than paragraphs (owner: "show, don't just tell").
 * Balanced on purpose: the three promises first, then what the app stands for (owner: private by design,
 * environmentally conscious, bridging the digital divide), then the person's health map.
 * Every diagram has one spoken summary for VoiceOver/TalkBack. Copy: src/i18n/about.ts.
 */
function H({ children }: { children: ReactNode }) {
  const c = useTheme();
  return (
    <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>
      {children}
    </Text>
  );
}
function Sub({ children }: { children: ReactNode }) {
  const c = useTheme();
  return <Text style={[Type.subheadline, { color: c.textSecondary }]}>{children}</Text>;
}
function Dot({ sf, color, size = 44 }: { sf: string; color: string; size?: number }) {
  const c = useTheme();
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: c.backgroundSelected }}>
      <Icon sf={sf} size={size * 0.48} color={color} />
    </View>
  );
}
function Chip({ text, sf, color }: { text: string; sf?: string; color?: string }) {
  const c = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 999, backgroundColor: c.backgroundSelected }}>
      {sf ? <Icon sf={sf} size={15} color={color ?? c.primary} /> : null}
      <Text style={[Type.footnote, { color: c.text, fontWeight: '600', flexShrink: 1 }]}>{text}</Text>
    </View>
  );
}
function Down() {
  const c = useTheme();
  return (
    <View style={{ alignItems: 'center', paddingVertical: 2 }} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <Icon sf="arrow.down" size={22} color={c.primary} />
    </View>
  );
}

export default function AboutApp() {
  const c = useTheme();
  const t = useT();
  const k = (s: string) => t(s as MessageKey);

  const promises = [
    { sf: 'stethoscope', title: k('about.pDoctor'), chip: k('about.pDoctorChip') },
    { sf: 'pills.fill', title: k('about.pMed'), chip: k('about.pMedChip') },
    { sf: 'testtube.2', title: k('about.pLab'), chip: k('about.pLabChip') },
  ];
  const stand = [
    { sf: 'lock.fill', title: k('about.privateTitle'), text: k('about.standPrivate') },
    { sf: 'leaf.fill', title: k('about.planetTitle'), text: k('about.standPlanet') },
    { sf: 'globe', title: k('about.divideTitle'), text: k('about.standDivide') },
  ];
  const divide = [
    { sf: 'dollarsign.circle', need: k('about.divMoney'), fix: k('about.divMoneyFix') },
    { sf: 'wifi.slash', need: k('about.divNet'), fix: k('about.divNetFix') },
    { sf: 'globe', need: k('about.divLang'), fix: k('about.divLangFix') },
    { sf: 'mic.fill', need: k('about.divRead'), fix: k('about.divReadFix') },
  ];
  const before = [1, 2, 3, 4].map((i) => k(`about.before${i}`));
  const after = [1, 2, 3, 4].map((i) => k(`about.after${i}`));
  const hub = [
    { sf: 'pills.fill', text: k('about.hubMeds') },
    { sf: 'testtube.2', text: k('about.hubLabs') },
    { sf: 'heart.fill', text: k('about.hubConds') },
    { sf: 'person.2.fill', text: k('about.hubTeam') },
  ];
  const ways = [
    { sf: 'mic.fill', text: k('about.wTalk') },
    { sf: 'camera.fill', text: k('about.wCamera') },
    { sf: 'waveform', text: k('about.wHands') },
    { sf: 'globe', text: k('about.wLangs') },
    { sf: 'textformat.size', text: k('about.wText') },
    { sf: 'wifi.slash', text: k('about.wOffline') },
  ];
  const inside = [
    { sf: 'sparkles', text: k('about.inAi') },
    { sf: 'person.crop.circle', text: k('about.inProfile') },
    { sf: 'mic.fill', text: k('about.inVoice') },
    { sf: 'camera.fill', text: k('about.inPhotos') },
  ];

  return (
    <Screen noTopInset>
      {/* Hero + the three promises */}
      <GlassCard key="hero" tint="human" gap={14} testID="about-hero">
        <Text accessibilityRole="header" style={[Type.title2, { color: c.text }]}>
          {k('about.heroTitle')}
        </Text>
        <Sub>{k('about.heroSub')}</Sub>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          {promises.map((p) => (
            <View
              key={p.sf}
              accessible
              accessibilityLabel={`${p.title}. ${p.chip}`}
              style={{ flexGrow: 1, flexBasis: 96, minWidth: 96, alignItems: 'center', gap: 8, padding: 12, borderRadius: Radius.card, backgroundColor: c.glassFill, borderWidth: 0.5, borderColor: c.glassStroke }}>
              <Dot sf={p.sf} color={c.primary} size={48} />
              <Text style={[Type.subheadline, { color: c.text, fontWeight: '700', textAlign: 'center' }]}>{p.title}</Text>
              <Text style={[Type.caption1, { color: c.primary, fontWeight: '600', textAlign: 'center' }]}>{p.chip}</Text>
            </View>
          ))}
        </View>
      </GlassCard>

      {/* What the app stands for: the three values, up front; each has its own section below */}
      <GlassCard key="stand" gap={10} testID="about-stand">
        <H>{k('about.standTitle')}</H>
        {stand.map((p) => (
          <View
            key={p.title}
            accessible
            accessibilityLabel={`${p.title}. ${p.text}`}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: Radius.card, backgroundColor: c.backgroundSelected }}>
            <Dot sf={p.sf} color={c.primary} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[Type.subheadline, { color: c.text, fontWeight: '700' }]}>{p.title}</Text>
              <Text style={[Type.footnote, { color: c.textSecondary }]}>{p.text}</Text>
            </View>
          </View>
        ))}
      </GlassCard>

      {/* The health map: the center of the app, theirs alone. Right after the three promises. */}
      <GlassCard key="knows" gap={10} testID="about-knows">
        <H>{k('about.knowsTitle')}</H>
        <View
          accessible
          accessibilityLabel={`${k('about.hubYou')}: ${hub.map((h) => h.text).join(', ')}. ${k('about.hubAnswer')}.`}
          style={{ alignItems: 'center', gap: 8 }}>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Chip text={hub[0].text} sf={hub[0].sf} />
            <Chip text={hub[1].text} sf={hub[1].sf} />
          </View>
          <View style={{ alignItems: 'center', gap: 4, paddingVertical: 12, paddingHorizontal: 22, borderRadius: 999, backgroundColor: c.primary }}>
            <Icon sf="person.crop.circle" size={30} color={c.onPrimary} />
            <Text style={[Type.headline, { color: c.onPrimary }]}>{k('about.hubYou')}</Text>
          </View>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Chip text={hub[2].text} sf={hub[2].sf} />
            <Chip text={hub[3].text} sf={hub[3].sf} />
          </View>
          <Down />
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, borderRadius: Radius.card, backgroundColor: c.backgroundSelected }}>
            <Icon sf="sparkles" size={20} color={c.primary} />
            <Text style={[Type.subheadline, { color: c.text, fontWeight: '600', flexShrink: 1 }]}>{k('about.hubAnswer')}</Text>
          </View>
        </View>
        <View style={{ gap: 8 }}>
          {(['about.mapOwn1', 'about.mapOwn2', 'about.mapOwn3', 'about.mapOwn4'] as const).map((key, i) => (
            <View key={key} style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
              <Icon sf={['hand.raised.fill', 'lock.fill', 'sparkles', 'arrow.up.doc.fill'][i]} size={18} color={c.primary} />
              <Text style={[Type.subheadline, { color: c.text, flex: 1 }]}>{k(key)}</Text>
            </View>
          ))}
        </View>
        <GlassButton testID="about-see-map" title={k('about.mapSee')} variant="glass" onPress={() => router.push('/you' as never)} />
      </GlassCard>

      {/* Why it matters: before → after */}
      <GlassCard key="why" gap={10} testID="about-why">
        <H>{k('about.whyTitle')}</H>
        <View accessible accessibilityLabel={`${k('about.beforeTitle')}: ${before.join(', ')}.`} style={{ gap: 8 }}>
          <Text style={[Type.footnote, { color: c.danger, fontWeight: '700', textTransform: 'uppercase' }]}>{k('about.beforeTitle')}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {before.map((b) => (
              <Chip key={b} text={b} sf="xmark.circle.fill" color={c.danger} />
            ))}
          </View>
        </View>
        <Down />
        <View accessible accessibilityLabel={`${k('about.afterTitle')}: ${after.join(', ')}.`} style={{ gap: 8 }}>
          <Text style={[Type.footnote, { color: c.primary, fontWeight: '700', textTransform: 'uppercase' }]}>{k('about.afterTitle')}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {after.map((a) => (
              <Chip key={a} text={a} sf="checkmark.circle.fill" color={c.primary} />
            ))}
          </View>
        </View>
      </GlassCard>

      {/* A real-world price comparison */}
      <PriceCompare
          key="save"
          testID="about-save"
          title={k('about.saveTitle')}
          items={[
            { label: k('about.saveRetail'), low: 45, estimate: true },
            { label: k('about.saveCostPlus'), low: 10.66 },
          ]}
          note={k('about.saveNote')}
        />

      {/* Ways to use it */}
      <GlassCard key="ways" gap={10} testID="about-ways">
        <H>{k('about.waysTitle')}</H>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          {ways.map((w) => (
            <View
              key={w.sf}
              accessible
              accessibilityLabel={w.text}
              style={{ flexGrow: 1, flexBasis: 140, minWidth: 140, flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, borderRadius: Radius.card, backgroundColor: c.backgroundSelected }}>
              <Icon sf={w.sf} size={24} color={c.primary} />
              <Text style={[Type.footnote, { color: c.text, fontWeight: '600', flexShrink: 1 }]}>{w.text}</Text>
            </View>
          ))}
        </View>
      </GlassCard>

      {/* Privacy diagram: what stays inside the phone, and the only two ways anything leaves */}
      <GlassCard key="private" tint="accent" gap={12} testID="about-private">
        <H>{k('about.privateTitle')}</H>
        <View
          accessible
          accessibilityLabel={`${k('about.phoneLabel')}: ${inside.map((i) => i.text).join(', ')}.`}
          style={{ alignSelf: 'center', width: '82%', maxWidth: 300, gap: 10, padding: 16, paddingTop: 12, borderRadius: 34, borderWidth: 2, borderColor: c.text }}>
          <View style={{ alignSelf: 'center', width: 64, height: 6, borderRadius: 3, backgroundColor: c.text, opacity: 0.6 }} />
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
            <Icon sf="lock.fill" size={18} color={c.primary} />
            <Text style={[Type.footnote, { color: c.text, fontWeight: '700' }]}>{k('about.phoneLabel')}</Text>
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'center' }}>
            {inside.map((i) => (
              <Chip key={i.text} text={i.text} sf={i.sf} />
            ))}
          </View>
        </View>
        {[
          { sf: 'magnifyingglass', text: k('about.outLookup') },
          { sf: 'checkmark.shield', text: k('about.outCloud') },
        ].map((o) => (
          <View key={o.sf} accessible accessibilityLabel={o.text} style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
            <Icon sf="arrow.up.right" size={18} color={c.textSecondary} />
            <Icon sf={o.sf} size={18} color={c.primary} />
            <Text style={[Type.footnote, { color: c.text, flex: 1 }]}>{o.text}</Text>
          </View>
        ))}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {[k('about.noAds'), k('about.noTracking'), k('about.noSelling')].map((x) => (
            <Chip key={x} text={x} sf="checkmark.circle.fill" />
          ))}
        </View>
      </GlassCard>

      {/* Planet: cloud AI vs on-phone AI */}
      <GlassCard key="planet" gap={10} testID="about-planet">
        <H>{k('about.planetTitle')}</H>
        {[
          { sf: 'server.rack', label: k('about.cloudLabel'), line: k('about.cloudLine'), color: c.textSecondary, icons: ['bolt.fill', 'drop.fill'] },
          { sf: 'iphone', label: k('about.phoneAiLabel'), line: k('about.phoneAiLine'), color: c.primary, icons: ['leaf.fill'] },
        ].map((r) => (
          <View
            key={r.sf}
            accessible
            accessibilityLabel={`${r.label}: ${r.line}`}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: Radius.card, backgroundColor: c.backgroundSelected }}>
            <Dot sf={r.sf} color={r.color} />
            <View style={{ flex: 1, gap: 2 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text style={[Type.subheadline, { color: c.text, fontWeight: '700' }]}>{r.label}</Text>
                {r.icons.map((i) => (
                  <Icon key={i} sf={i} size={15} color={r.color} />
                ))}
              </View>
              <Text style={[Type.footnote, { color: c.textSecondary }]}>{r.line}</Text>
            </View>
          </View>
        ))}
      </GlassCard>

      {/* Digital divide: what gets in the way → what the app does about it */}
      <GlassCard key="divide" gap={10} testID="about-divide">
        <H>{k('about.divideTitle')}</H>
        {divide.map((p) => (
          <View
            key={p.need}
            accessible
            accessibilityLabel={`${p.need}. ${p.fix}`}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: Radius.card, backgroundColor: c.backgroundSelected }}>
            <Dot sf={p.sf} color={c.primary} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[Type.subheadline, { color: c.text, fontWeight: '700' }]}>{p.need}</Text>
              <Text style={[Type.footnote, { color: c.textSecondary }]}>{p.fix}</Text>
            </View>
          </View>
        ))}
      </GlassCard>

      {/* Safety */}
      <GlassCard key="safe" gap={10} testID="about-safe">
        <H>{k('about.safeTitle')}</H>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          {[
            { n: '911', label: k('about.safe911'), bg: c.danger },
            { n: '988', label: k('about.safe988'), bg: c.primary },
          ].map((s) => (
            <View key={s.n} accessible accessibilityLabel={`${s.n}: ${s.label}`} style={{ flex: 1, alignItems: 'center', paddingVertical: 12, borderRadius: Radius.card, backgroundColor: s.bg }}>
              <Text style={{ color: c.onPrimary, fontSize: 28, fontWeight: '800' }}>{s.n}</Text>
              <Text style={[Type.footnote, { color: c.onPrimary, fontWeight: '700' }]}>{s.label}</Text>
            </View>
          ))}
        </View>
        <Sub>{k('about.safeSub')}</Sub>
      </GlassCard>

      <Text key="closing" style={[Type.headline, { color: c.text, textAlign: 'center', paddingHorizontal: 8 }]}>
        {k('about.closing')}
      </Text>
      <GlassButton key="privacy" testID="about-privacy" title={k('about.privacyLink')} variant="glass" onPress={() => router.push('/more/privacy')} />
      <GlassButton key="us" testID="about-us" title={k('about.aboutUsLink')} variant="glass" onPress={() => router.push('/more/about')} />
    </Screen>
  );
}

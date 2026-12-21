import { router, Stack, useLocalSearchParams } from 'expo-router';
import { ScrollView, Share, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/calm';
import { HeartButton } from '@/components/feature-tile';
import { toolName, toolTagline } from '@/components/feature-ui';
import { FadeIn, PressableScale } from '@/components/glass';
import { Frost, OnScene, Scene, sceneFor, sceneShadow } from '@/components/scene';
import { BottomTabInset, MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { getFeature, type Feature } from '@/lib/features';
import { onFloatScroll } from '@/lib/float-buttons';
import { useLang } from '@/lib/i18n';
import { inExpoGo } from '@/lib/native';

/** One feature, Tide content-detail style: hero, what it does, where it comes from, privacy, related, and a sticky Try it. */
export default function FeatureDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const f = getFeature(String(id));

  if (!f) {
    return (
      <View style={{ flex: 1, backgroundColor: c.meshBase, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
        <Stack.Screen options={{ title: '' }} />
        <Scene dim />
        <Text style={{ color: OnScene.text, fontSize: 17 }}>{t('tools.dGone')}</Text>
      </View>
    );
  }

  const name = toolName(f, lang);
  const tag = toolTagline(f, lang);
  const related = (f.next ?? []).map(getFeature).filter((x): x is Feature => !!x);
  const footer = insets.bottom + BottomTabInset + 12;

  return (
    <View style={{ flex: 1, backgroundColor: c.meshBase }}>
      <Stack.Screen options={{ title: '' }} />
      <Scene dim kind={sceneFor(f.route.split('?')[0])} />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        scrollEventThrottle={32}
        onScroll={onFloatScroll}
        contentContainerStyle={{ padding: Spacing.three, paddingBottom: footer + 80, gap: 14, width: '100%', maxWidth: MaxContentWidth, alignSelf: 'center' }}>
        <FadeIn index={0} style={{ alignItems: 'center', gap: 12, paddingTop: 8 }}>
          <View style={{ width: 92, height: 92, borderRadius: 46, backgroundColor: c.glassFill, borderWidth: 1, borderColor: c.glassStroke, alignItems: 'center', justifyContent: 'center' }}>
            <Icon sf={f.sf ?? 'sparkles'} size={42} color={OnScene.text} />
          </View>
          <Text accessibilityRole="header" style={{ color: OnScene.text, fontSize: 28, fontWeight: '700', textAlign: 'center', ...sceneShadow }}>
            {name}
          </Text>
          <Text style={{ color: OnScene.soft, fontSize: 16, textAlign: 'center', ...sceneShadow }}>{tag}</Text>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Frost radius={999} style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 4 }}>
              <HeartButton id={f.id} size={18} testID="detail-pin" />
            </Frost>
            <PressableScale
              testID="detail-share"
              accessibilityRole="button"
              accessibilityLabel={t('tools.dShare')}
              haptic="selection"
              onPress={() => Share.share({ message: t('tools.dShareText', { name, tagline: tag }) })}>
              <Frost radius={999} style={{ paddingHorizontal: 14, paddingVertical: 8 }}>
                <Icon sf="square.and.arrow.up" size={18} color={OnScene.text} />
              </Frost>
            </PressableScale>
          </View>
          {f.fullAppOnly && inExpoGo ? <Text style={{ color: OnScene.faint, fontSize: 13 }}>{t('tools.dFullApp')}</Text> : null}
        </FadeIn>

        <FadeIn index={1}>
          <Block title={t('tools.dWhat')} text={f.what} />
        </FadeIn>
        <FadeIn index={2}>
          <Block title={t('tools.dSource')} text={f.source} />
        </FadeIn>
        <FadeIn index={3}>
          <Block title={t('tools.dPrivacy')} text={f.privacy} sf="lock.fill" />
        </FadeIn>
        <FadeIn index={4}>
          <Block title={t('tools.dNeeds')} text={f.needs} />
        </FadeIn>

        {related.length ? (
          <FadeIn index={5} style={{ gap: 10 }}>
            <Text style={{ color: OnScene.text, fontSize: 18, fontWeight: '600', ...sceneShadow }}>{t('tools.dRelated')}</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }}>
              {related.map((r) => (
                <PressableScale key={r.id} testID={`related-${r.id}`} accessibilityRole="button" accessibilityLabel={toolName(r, lang)} haptic="selection" onPress={() => router.push(`/feature/${r.id}` as never)}>
                  <Frost radius={18} style={{ width: 140, height: 110, padding: 14, justifyContent: 'space-between' }}>
                    <Icon sf={r.sf ?? 'sparkles'} size={20} color={OnScene.text} />
                    <Text style={{ color: OnScene.text, fontSize: 14, fontWeight: '500' }} numberOfLines={2}>
                      {toolName(r, lang)}
                    </Text>
                  </Frost>
                </PressableScale>
              ))}
            </ScrollView>
          </FadeIn>
        ) : null}
      </ScrollView>

      <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: Spacing.three, paddingBottom: footer, paddingTop: 10, alignItems: 'center' }}>
        <PressableScale
          testID="detail-try"
          accessibilityRole="button"
          accessibilityLabel={`${t('tools.dTry')}: ${name}`}
          haptic="selection"
          onPress={() => router.push(f.route as never)}
          style={{ width: '100%', maxWidth: 520, backgroundColor: c.primary, borderRadius: 999, paddingVertical: 16, alignItems: 'center', shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 14, shadowOffset: { width: 0, height: 6 } }}>
          <Text style={{ color: c.onPrimary, fontSize: 17, fontWeight: '700' }}>{t('tools.dTry')}</Text>
        </PressableScale>
      </View>
    </View>
  );
}

function Block({ title, text, sf }: { title: string; text: string; sf?: string }) {
  return (
    <Frost radius={22} style={{ padding: 16, gap: 6 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        {sf ? <Icon sf={sf} size={13} color={OnScene.soft} /> : null}
        <Text style={{ color: OnScene.soft, fontSize: 13, fontWeight: '600' }}>{title}</Text>
      </View>
      <Text style={{ color: OnScene.text, fontSize: 15.5, lineHeight: 22 }}>{text}</Text>
    </Frost>
  );
}

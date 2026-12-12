import { router, Stack, useLocalSearchParams } from 'expo-router';
import { ScrollView, Share, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/calm';
import { HeartButton } from '@/components/feature-tile';
import { FadeIn, PressableScale } from '@/components/glass';
import { Frost, OnScene, Scene, sceneFor, sceneShadow } from '@/components/scene';
import { BottomTabInset, MaxContentWidth, Spacing } from '@/constants/theme';
import { getFeature, type Feature } from '@/lib/features';
import { inExpoGo } from '@/lib/native';

/** One feature, Tide content-detail style: hero, what it does, where it comes from, privacy, related, and a sticky Try it. */
export default function FeatureDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const f = getFeature(String(id));

  if (!f) {
    return (
      <View style={{ flex: 1, backgroundColor: '#2A2229', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
        <Stack.Screen options={{ title: 'Not found' }} />
        <Scene dim />
        <Text style={{ color: OnScene.text, fontSize: 17 }}>That feature isn’t here anymore.</Text>
      </View>
    );
  }

  const related = (f.next ?? []).map(getFeature).filter((x): x is Feature => !!x);
  const footer = insets.bottom + BottomTabInset + 12;

  return (
    <View style={{ flex: 1, backgroundColor: '#2A2229' }}>
      <Stack.Screen options={{ title: '' }} />
      <Scene dim kind={sceneFor(f.route.split('?')[0])} />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ padding: Spacing.three, paddingBottom: footer + 80, gap: 14, width: '100%', maxWidth: MaxContentWidth, alignSelf: 'center' }}>
        <FadeIn index={0} style={{ alignItems: 'center', gap: 12, paddingTop: 8 }}>
          <View style={{ width: 92, height: 92, borderRadius: 46, backgroundColor: 'rgba(255,255,255,0.16)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.28)', alignItems: 'center', justifyContent: 'center' }}>
            <Icon sf={f.sf ?? 'sparkles'} size={42} color={OnScene.text} />
          </View>
          <Text accessibilityRole="header" style={{ color: OnScene.text, fontSize: 28, fontWeight: '700', textAlign: 'center', ...sceneShadow }}>
            {f.title}
          </Text>
          <Text style={{ color: OnScene.soft, fontSize: 16, textAlign: 'center', ...sceneShadow }}>{f.tagline}</Text>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Frost radius={999} style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 4 }}>
              <HeartButton id={f.id} size={18} testID="detail-pin" />
            </Frost>
            <PressableScale
              testID="detail-share"
              accessibilityRole="button"
              accessibilityLabel="Share"
              haptic="selection"
              onPress={() => Share.share({ message: `${f.title}: ${f.tagline}\n\n${f.what}\n\nFrom the Super Health Family app.` })}>
              <Frost radius={999} style={{ paddingHorizontal: 14, paddingVertical: 8 }}>
                <Icon sf="square.and.arrow.up" size={18} color={OnScene.text} />
              </Frost>
            </PressableScale>
          </View>
          {f.fullAppOnly && inExpoGo ? <Text style={{ color: OnScene.faint, fontSize: 13 }}>Works in the full app.</Text> : null}
        </FadeIn>

        <FadeIn index={1}>
          <Block title="What it does" text={f.what} />
        </FadeIn>
        <FadeIn index={2}>
          <Block title="Where it comes from" text={f.source} />
        </FadeIn>
        <FadeIn index={3}>
          <Block title="Your privacy" text={f.privacy} sf="lock.fill" />
        </FadeIn>
        <FadeIn index={4}>
          <Block title="What you need" text={f.needs} />
        </FadeIn>

        {related.length ? (
          <FadeIn index={5} style={{ gap: 10 }}>
            <Text style={{ color: OnScene.text, fontSize: 18, fontWeight: '600', ...sceneShadow }}>Related</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }}>
              {related.map((r) => (
                <PressableScale key={r.id} testID={`related-${r.id}`} accessibilityRole="button" accessibilityLabel={r.title} haptic="selection" onPress={() => router.push(`/feature/${r.id}` as never)}>
                  <Frost radius={18} style={{ width: 140, height: 110, padding: 14, justifyContent: 'space-between' }}>
                    <Icon sf={r.sf ?? 'sparkles'} size={20} color={OnScene.text} />
                    <Text style={{ color: OnScene.text, fontSize: 14, fontWeight: '500' }} numberOfLines={2}>
                      {r.title}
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
          accessibilityLabel={`Try ${f.title}`}
          haptic="selection"
          onPress={() => router.push(f.route as never)}
          style={{ width: '100%', maxWidth: 520, backgroundColor: '#FFFFFF', borderRadius: 999, paddingVertical: 16, alignItems: 'center', shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 14, shadowOffset: { width: 0, height: 6 } }}>
          <Text style={{ color: '#1B2033', fontSize: 17, fontWeight: '700' }}>Try it</Text>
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

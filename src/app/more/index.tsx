import Constants from 'expo-constants';
import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, Switch, Text, View } from 'react-native';

import { FirstRun } from '@/components/first-run';
import { PressableScale } from '@/components/glass';
import { Card, Chip, H, Hero, LanguagePicker, Muted, Screen } from '@/components/ui';
import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { t, useLang } from '@/lib/i18n';
import { authAvailable, displayName, useAuth } from '@/lib/auth';
import { useLock } from '@/lib/lock';
import { usePlus } from '@/lib/plus';
import { clearForm } from '@/lib/profile';
import { setMotion, useMotion } from '@/lib/motion-pref';
import { setSimple, useSimple } from '@/lib/simple-mode';

function Row({ title, sub, onPress, testID }: { title: string; sub?: string; onPress: () => void; testID?: string }) {
  const c = useTheme();
  return (
    <PressableScale
      testID={testID}
      accessibilityRole="button"
      haptic="selection"
      onPress={onPress}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 14, paddingHorizontal: 14, minHeight: 52 }}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: c.text, fontSize: 16, fontWeight: '600' }}>{title}</Text>
        {sub ? <Text style={{ color: c.textSecondary, fontSize: 13.5 }}>{sub}</Text> : null}
      </View>
      <Text style={{ color: c.textSecondary, fontSize: 20 }}>›</Text>
    </PressableScale>
  );
}

export default function More() {
  const c = useTheme();
  const { lang } = useLang();
  const lock = useLock();
  const simple = useSimple();
  const motion = useMotion();
  const [onboard, setOnboard] = useState<null | number>(null);
  const [taps, setTaps] = useState(0);
  const { session } = useAuth();
  const plus = usePlus();
  const group = { borderWidth: 0.5, borderColor: c.glassStroke, backgroundColor: c.glassFill, borderRadius: Radius.card, overflow: 'hidden' as const };
  const sep = <View style={{ height: 0.5, backgroundColor: c.line, marginLeft: 14 }} />;
  return (
    <Screen>
      <Hero title={t('more', lang)} subtitle="Your settings, privacy, and how Super Health works." />
      <View style={group}>
        <Row
          testID="more-account"
          title={session ? displayName(session) : 'Account'}
          sub={session ? (plus.plus ? 'Super Health Plus' : 'Free plan') : authAvailable ? 'Optional. Sign in so your plan follows you.' : 'No account needed. Everything stays on this phone.'}
          onPress={() => router.push('/more/account' as never)}
        />
        {sep}
        <Row testID="more-plus" title="Super Health Plus" sub={plus.plus ? 'Active. Thank you.' : 'Extras for the whole family. The core stays free.'} onPress={() => router.push('/more/plus' as never)} />
      </View>
      <Card>
        <H level={3}>{t('language', lang)}</H>
        <LanguagePicker />
        <Muted style={{ fontSize: 13 }}>Most guide sections are translated. Your list’s results are in English for now.</Muted>
      </Card>
      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <H level={3}>Simple mode</H>
          <Switch testID="more-simple" value={simple} onValueChange={setSimple} />
        </View>
        <Muted style={{ fontSize: 13 }}>Four big buttons with extra-large words, read out loud: Talk to me, I took my pills, Call family and Emergency. Great for grandparents. Set their emergency card first so “Call family” rings the right person.</Muted>
      </Card>
      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <H level={3}>Moving backgrounds</H>
          <Switch testID="more-motion" value={motion} onValueChange={setMotion} />
        </View>
        <Muted style={{ fontSize: 13 }}>The calm scenery gently moves. Turn this off for still backgrounds, which can also save a little battery.</Muted>
      </Card>
      {onboard !== null ? <FirstRun forceOpen startStep={onboard} onClose={() => setOnboard(null)} /> : null}
      <View style={group}>
        <Row testID="more-memory" title="What Super Health knows about me" sub="The health memory your AI helper uses. Edit anything." onPress={() => router.push('/tools/memory' as never)} />
        {sep}
        <Row testID="more-needs" title="Answer the get-to-know-you questions" sub="About 2 minutes. Tap or talk." onPress={() => router.push('/tools/interview' as never)} />
        {sep}
        <Row testID="more-welcome" title="See the welcome screens again" sub="Language, safety, AI helper and Apple Health" onPress={() => setOnboard(0)} />
        {sep}
        <Row testID="more-everything" title="Everything Super Health can do" sub="Every tool and screen, grouped. Your AI helper can open any of them for you." onPress={() => router.push('/tools')} />
        {sep}
        <Row testID="more-picks" title="Personal picks" sub="What to consider, ask and explore, for you or family" onPress={() => router.push('/tools/insights' as never)} />
        {sep}
        <Row testID="more-chat" title="Chat with the AI helper" sub="Talk about anything, any time" onPress={() => router.push('/tools/chat')} />
        {sep}
        <Row testID="more-persona" title="AI personality" sub="How the chat talks to you" onPress={() => router.push('/tools/persona' as never)} />
        {sep}
        <Row title="Set up the AI helper" sub="Pick the on-phone model size, or use your own Google key" onPress={() => router.push('/tools/ai-settings')} />
      </View>
      <View style={group}>
        <Row testID="more-about" title="About us" sub="Our founders, how items are rated and what this isn't" onPress={() => router.push('/more/about')} />
        {sep}
        <Row title="Terms of use and medical disclaimer" onPress={() => router.push('/more/terms')} />
        {sep}
        <Row title="Privacy policy" sub="Account optional, no tracking, nothing sold" onPress={() => router.push('/more/privacy')} />
        {sep}
        <Row title="Main sources" sub="The studies and articles behind the list" onPress={() => router.push('/more/sources')} />
        {sep}
        <Row title="Report a mistake" sub="A wrong price, a broken link or something that doesn't sound right" onPress={() => router.push('/more/report')} />
      </View>
      <Card>
        <H level={3}>Your privacy</H>
        <Muted>
          Everything you enter in My list stays on this phone. No account is needed, and nothing you enter there is sent to us or anyone else.
        </Muted>
        {lock.supported ? (
          <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
            <Text style={{ color: c.text, fontSize: 15, fontWeight: '600', marginRight: 4 }}>App lock ({lock.method})</Text>
            <Chip label="Off" selected={!lock.enabled} onPress={() => lock.enabled && lock.setEnabled(false)} />
            <Chip label="On" selected={lock.enabled} onPress={() => !lock.enabled && lock.setEnabled(true)} />
          </View>
        ) : null}
        <Pressable
          accessibilityRole="button"
          onPress={() =>
            Alert.alert('Clear my info?', 'This removes everything you entered from this phone.', [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Clear', style: 'destructive', onPress: () => clearForm() },
            ])
          }>
          <Text style={{ color: c.danger, fontWeight: '700', fontSize: 15, paddingVertical: 6 }}>Clear my info</Text>
        </Pressable>
      </Card>
      <Pressable
        testID="version-line"
        accessibilityLabel="App version"
        onPress={() => {
          const n = taps + 1;
          if (n >= 5) {
            setTaps(0);
            router.push('/tools/admin' as never);
          } else setTaps(n);
        }}>
        <Muted style={{ textAlign: 'center', fontSize: 12.5 }}>
          Super Health {Constants.expoConfig?.version ?? ''} · Education, not medical advice · Emergency? Call 911
        </Muted>
      </Pressable>
    </Screen>
  );
}

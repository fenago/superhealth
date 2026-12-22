import AsyncStorage from '@/lib/store';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { Icon, useCalm } from '@/components/calm';
import { GlassButton, GlassCard, PressableScale } from '@/components/glass';
import { Markdown } from '@/components/markdown';
import { Frost, OnScene } from '@/components/scene';
import { Muted } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { aiReady, aiState, aiSupported, cloudProvider, runAI, useAI, usingCloud } from '@/lib/ai';
import { cloudAllows, useCloudConsent } from '@/lib/consent';
import { parseReply } from '@/lib/agent';
import { getFeature, type Feature } from '@/lib/features';
import { healthAvailable, readHealth } from '@/lib/health';
import { healthName } from '@/lib/platform-words';
import { completeness, displayName, HEALTH_LINKED_KEY, INTERVIEW_KEY, memoryContext, useMemory } from '@/lib/memory';
import { chatSystem, chatSystemPhone } from '@/lib/persona';
import { locationAllowed } from '@/lib/sensor-tools';
import { findNudges } from '@/lib/proactive';
import { usePeople } from '@/lib/people';
import { loadReadings } from '@/lib/readings';
import { describe, loadReminders } from '@/lib/reminders';
import { fwd } from '@/lib/rtl';
import { usePins } from '@/lib/pins';
import { useQuiet } from '@/lib/quiet';

const today = () => new Date().toISOString().slice(0, 10);

export function greeting(name: string, t: ReturnType<typeof useT>) {
  const h = new Date().getHours();
  if (h < 12) return name ? t('screens.greetMorningName', { name }) : t('screens.greetMorning');
  if (h < 18) return name ? t('screens.greetAfternoonName', { name }) : t('screens.greetAfternoon');
  return name ? t('screens.greetEveningName', { name }) : t('screens.greetEvening');
}

/**
 * What the phone knows right now (Apple Health, saved readings, reminders), in a few lines for the AI.
 * `cloud`: the brief will be written by Google, so only what the person allowed is included.
 */
async function sensorContext(cloud: boolean): Promise<string> {
  const out: string[] = [];
  const health = !cloud || cloudAllows('health');
  const list = !cloud || cloudAllows('list');
  if (health && healthAvailable() && (await AsyncStorage.getItem(HEALTH_LINKED_KEY)) === '1') {
    const h = await readHealth().catch(() => null);
    if (h) {
      if (h.stepsToday != null) out.push(`Steps so far today: ${Math.round(h.stepsToday)}.`);
      if (h.sleepHours != null) out.push(`Sleep last night: ${h.sleepHours.toFixed(1)} hours.`);
      if (h.restingHeartRate) out.push(`Resting heart rate: ${Math.round(h.restingHeartRate.value)} bpm.`);
      if (h.bloodPressure) out.push(`Latest blood pressure: ${h.bloodPressure.sys}/${h.bloodPressure.dia} on ${h.bloodPressure.date.toDateString()}.`);
      if (h.glucose) out.push(`Latest blood sugar: ${Math.round(h.glucose.value)} ${h.glucose.unit}.`);
      if (h.weight) out.push(`Weight: ${h.weight.value.toFixed(1)} ${h.weight.unit}.`);
    }
  }
  const rs = health ? (await loadReadings().catch(() => [])).slice(0, 6) : [];
  for (const r of rs) {
    const d = new Date(r.t).toDateString();
    if (r.kind === 'bp') out.push(`Saved blood pressure ${r.sys}/${r.dia} on ${d}.`);
    else out.push(`Saved blood sugar ${r.mgdl} mg/dL${r.fasting ? ' fasting' : ''} on ${d}.`);
  }
  const rem = list ? (await loadReminders().catch(() => [])).slice(0, 4) : [];
  if (rem.length) out.push(`Reminders set: ${rem.map((r) => describe(r)).join('; ')}.`);
  return out.join('\n') || 'No sensor data or readings yet.';
}

/** An AI-written brief for today, made once a day per person and kept on the phone. */
export function TodayBrief() {
  const c = useTheme();
  const t = useT();
  const ai = useAI();
  const { active } = usePeople();
  const [brief, setBrief] = useState<{ text: string; actions: Feature[] } | null>(null);
  const [live, setLive] = useState('');
  const [err, setErr] = useState('');
  const consent = useCloudConsent(cloudProvider(ai) ?? 'google');
  const key = `hsl-today-${active}-${today()}`;
  // With an own-key model chosen but no consent for background work, the brief needs Gemma on the phone.
  const needsDevice = usingCloud(ai) && !(consent.agreed && consent.background) && ai.status !== 'ready';
  const ready = aiReady(ai) && !needsDevice;

  const make = useCallback(async () => {
    setErr('');
    try {
      // The brief runs by itself. It goes to Google only if the person allowed background work (runAI checks),
      // and then only with the kinds of data they allowed.
      const cloud = usingCloud(aiState()) && cloudAllows('background');
      const nudges = !cloud || (cloudAllows('list') && cloudAllows('health')) ? (await findNudges().catch(() => [])).slice(0, 3).map((n) => n.title).join('; ') : '';
      const prompt = `What Super Health knows:\n${await memoryContext()}\n\nFrom the phone today:\n${await sensorContext(cloud)}\n\nThings the app noticed: ${nudges || 'nothing urgent'}.\n\nWrite today's brief for this person. First check the weather and their health trends with your functions. Start with one warm, bold line. Then at most 3 short bullets: something to notice in their numbers or a win to celebrate (if there is data), one small thing to do today, and one way to save money or get care if it fits them. If little is known yet, invite them warmly to tell you more. Under 90 words. No headings, no charts.`;
      const out = await runAI([{ type: 'text', text: prompt }], (so) => setLive(parseReply(so).text), undefined, chatSystem(), {
        tools: true,
        background: true,
        phoneSystem: chatSystemPhone(),
        // The brief runs by itself, so the weather is read only when location is already allowed: no surprise prompt.
        checks: ['get_health_trends', ...((await locationAllowed()) ? ['get_weather'] : [])],
      });
      const r = parseReply(out);
      setBrief({ text: r.text, actions: r.actions });
      await AsyncStorage.setItem(key, JSON.stringify({ text: r.text, actions: r.actions.map((a) => a.id) }));
    } catch (e: any) {
      if (e?.message !== 'busy') setErr(e?.message ?? t('screens.todayBriefFail'));
    } finally {
      setLive('');
    }
  }, [key, t]);

  useEffect(() => {
    let alive = true;
    (async () => {
      const s = await AsyncStorage.getItem(key);
      if (!alive) return;
      if (s) {
        const j = JSON.parse(s);
        setBrief({ text: j.text, actions: (j.actions ?? []).map(getFeature).filter(Boolean) });
      } else {
        setBrief(null);
        if (ready && !ai.busy) make();
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ready]);

  if (needsDevice) {
    return (
      <GlassCard gap={8}>
        <Text style={[Type.headline, { color: c.text }]}>☀️ {t('screens.todayBrief')}</Text>
        <Muted>{t('screens.todayBriefDevice')}</Muted>
        <GlassButton title={t('screens.todayAiSettings')} variant="glass" icon="sparkles" onPress={() => router.push('/tools/ai-settings')} />
      </GlassCard>
    );
  }

  if (!ready) {
    const loading = ai.status === 'downloading' || ai.status === 'loading';
    return (
      <GlassCard gap={8}>
        <Text style={[Type.headline, { color: c.text }]}>☀️ {t('screens.todayBrief')}</Text>
        <Muted>
          {loading
            ? t('screens.todayGettingReady', { pct: Math.round(ai.progress * 100) })
            : t('screens.todayTurnOnBody')}
        </Muted>
        {!loading ? <GlassButton title={aiSupported() ? t('screens.todayTurnOn') : t('screens.todaySetUp')} variant="glass" icon="sparkles" onPress={() => router.push('/tools/ai-settings')} /> : null}
      </GlassCard>
    );
  }

  return (
    <GlassCard gap={10} testID="today-brief">
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text style={[Type.headline, { color: c.text }]}>☀️ {t('screens.todayToday')}</Text>
        {brief && !ai.busy ? (
          <Pressable accessibilityRole="button" onPress={make} hitSlop={8}>
            <Text style={{ color: c.link, fontSize: 13, fontWeight: '700' }}>{t('screens.todayRefresh')}</Text>
          </Pressable>
        ) : null}
      </View>
      {brief ? <Markdown text={brief.text} /> : live ? <Markdown text={live} busy /> : <Muted>{t('screens.todayWriting')}</Muted>}
      {err ? <Muted style={{ color: c.danger }}>{err}</Muted> : null}
      {brief?.actions.map((f) => (
        <GlassButton key={f.id} title={`${f.icon} ${f.title}`} variant="glass" onPress={() => router.push(f.route as never)} />
      ))}
    </GlassCard>
  );
}

type Step = { id: string; title: string; sub: string; sf: string; emoji: string; done: boolean; go: () => void };

/** "Get the most out of Super Health": the setup steps, with a progress ring of sorts. Hides when all done. */
export function SetupChecklist({ scene }: { scene?: boolean } = {}) {
  const c = useTheme();
  const t = useT();
  const k = useCalm();
  const ai = useAI();
  const mem = useMemory();
  const { people } = usePeople();
  const pins = usePins();
  const quietProfile = useQuiet('profile');
  const quietHealth = useQuiet('health');
  const [flags, setFlags] = useState({ interview: false, health: false, reminders: false });

  useEffect(() => {
    Promise.all([AsyncStorage.getItem(INTERVIEW_KEY), AsyncStorage.getItem(HEALTH_LINKED_KEY), loadReminders().catch(() => [])]).then(([i, h, r]) =>
      setFlags({ interview: i === '1', health: h === '1', reminders: r.length > 0 }),
    );
  }, [mem]);

  const { score } = completeness(mem);
  const steps: Step[] = [
    { id: 'ai', title: t('screens.setupAi'), sub: t('screens.setupAiSub'), sf: 'sparkles', emoji: '✨', done: aiReady(ai), go: () => router.push('/tools/ai-settings') },
    { id: 'interview', title: t('screens.setupInterview'), sub: t('screens.setupInterviewSub'), sf: 'mic.fill', emoji: '🎙️', done: flags.interview || score >= 0.6, go: () => router.push('/tools/interview' as never) },
    { id: 'meds', title: t('screens.setupMeds'), sub: t('screens.setupMedsSub'), sf: 'pills.fill', emoji: '💊', done: !!mem.form.meds || mem.facts.some((f) => f.kind === 'med'), go: () => router.push('/tools/interview' as never) },
    ...(healthAvailable() ? [{ id: 'health', title: t('screens.setupHealth'), sub: t('screens.setupHealthSub'), sf: 'heart.fill', emoji: '❤️', done: flags.health, go: () => router.push('/tools/health') }] : []),
    { id: 'family', title: t('screens.setupFamily'), sub: t('screens.setupFamilySub'), sf: 'person.3', emoji: '👨‍👩‍👧', done: people.length > 1, go: () => router.push('/build') },
    { id: 'reminders', title: t('screens.setupReminder'), sub: t('screens.setupReminderSub'), sf: 'bell.fill', emoji: '⏰', done: flags.reminders, go: () => router.push('/tools/reminders') },
  ];
  // Pinning moved here from setup: after the first win, not before it.
  steps.push({ id: 'pins', title: t('screens.setupPins'), sub: t('screens.setupPinsSub'), sf: 'pin.fill', emoji: '📌', done: pins.length > 0, go: () => router.push('/start?resume=1&extra=features' as never) });
  const done = steps.filter((s) => s.done).length;
  // Ask once: a step the person said "Not now" to elsewhere waits its two weeks (lib/quiet.ts).
  const skip = (id: string) => (quietProfile && (id === 'interview' || id === 'meds')) || (quietHealth && id === 'health');
  const s = steps.find((x) => !x.done && !skip(x.id));
  if (!s) return null;

  if (scene)
    return (
      <PressableScale testID="setup-checklist" accessibilityRole="button" accessibilityLabel={t('screens.setupNextA11y', { title: s.title })} haptic="selection" onPress={s.go} style={{ alignSelf: 'flex-start' }}>
        <Frost radius={999} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 7, paddingHorizontal: 12 }}>
          <Icon sf={s.sf} size={13} color={OnScene.text} />
          <Text style={{ color: OnScene.text, fontSize: 13, fontWeight: '500' }}>
            {s.title} · {done}/{steps.length}
          </Text>
          <Text style={{ color: OnScene.soft, fontSize: 14 }}>{fwd()}</Text>
        </Frost>
      </PressableScale>
    );

  return (
    <PressableScale
      testID="setup-checklist"
      accessibilityRole="button"
      accessibilityLabel={t('screens.setupNextSubA11y', { title: s.title, sub: s.sub })}
      haptic="selection"
      onPress={s.go}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: k.card, borderRadius: 28, padding: 18, borderWidth: 1, borderColor: k.edge }}>
      <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: k.dark ? 'rgba(255,255,255,0.12)' : '#FFFFFF', alignItems: 'center', justifyContent: 'center' }}>
        <Icon sf={s.sf} size={20} color={c.accent} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: k.soft, fontSize: 13, fontWeight: '500' }}>
          {t('screens.setupProgress', { done, total: steps.length })}
        </Text>
        <Text style={{ color: k.ink, fontSize: 16, fontWeight: '600' }}>{s.title}</Text>
      </View>
      <Text style={{ color: k.soft, fontSize: 20 }}>{fwd()}</Text>
    </PressableScale>
  );
}

/** The big "talk to me" card at the top of Today. */
export function TalkCard() {
  const c = useTheme();
  const t = useT();
  const mem = useMemory();
  const name = displayName(mem);
  return (
    <GlassCard gap={12} padding={18}>
      <Text accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
        {greeting(name, t)}
      </Text>
      <Text style={[Type.callout, { color: c.textSecondary }]}>{t('screens.talkIntro')}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <PressableScale
          testID="home-talk"
          accessibilityRole="button"
          accessibilityLabel={t('screens.talkA11y')}
          haptic="selection"
          onPress={() => router.push({ pathname: '/tools/chat', params: { talk: '1' } })}
          style={{ width: 72, height: 72, borderRadius: 36, backgroundColor: c.primary, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ fontSize: 32 }}>🎙️</Text>
        </PressableScale>
        <PressableScale testID="home-search" accessibilityRole="search" accessibilityLabel={t('screens.talkTypeA11y')} haptic="selection" onPress={() => router.push('/tools/chat')} style={{ flex: 1 }}>
          <GlassCard radius={999} padding={14} style={{ paddingHorizontal: 18 }}>
            <Text style={[Type.callout, { color: c.textSecondary }]} numberOfLines={1}>
              {t('screens.talkTypeHere')}
            </Text>
          </GlassCard>
        </PressableScale>
      </View>
    </GlassCard>
  );
}

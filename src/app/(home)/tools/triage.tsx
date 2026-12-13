import { router, Stack } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Linking, Platform, ScrollView, Text, View } from 'react-native';

import { CostBars, fmt } from '@/components/charts';
import { BigOption, QuestionTitle, SafetyDock, TelehealthOptions } from '@/components/doctor-ui';
import { NextSteps } from '@/components/feature-ui';
import { GlassButton } from '@/components/glass';
import { openLink } from '@/components/rich-text';
import { Bullets } from '@/components/tool-ui';
import { Card, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { CARE_COSTS, costText, isNight, openNow, PLACE_NAME, PRICES_CHECKED, PROBLEMS, type CareId } from '@/lib/care-costs';
import { saveTriage } from '@/lib/care-loop';
import { success } from '@/lib/haptics';
import { usePromise } from '@/lib/promises';

const RED: MessageKey[] = [
  'safety.redChest',
  'safety.redBreathing',
  'safety.redStroke',
  'safety.redFaint',
  'safety.redBleeding',
  'safety.redAllergy',
  'safety.redSeizure',
  'safety.redInjury',
  'safety.redPregnant',
  'safety.redBabyFever',
  'safety.redHeadache',
  'safety.redHarm',
];

function mapsUrl(q: string) {
  const e = encodeURIComponent(q);
  return Platform.OS === 'android' ? `geo:0,0?q=${e}` : `https://maps.apple.com/?q=${e}`;
}
const openMaps = (q: string) => Linking.openURL(mapsUrl(q)).catch(() => openLink(`https://maps.apple.com/?q=${encodeURIComponent(q)}`));

type Step = 'red' | 'problem' | 'age' | 'long' | 'ins' | 'result';
type Age = 'baby' | 'child' | 'adult' | 'senior';
type Long = 'today' | 'days' | 'week';
type Ins = 'yes' | 'no' | 'unsure';
const QUESTIONS: Step[] = ['problem', 'age', 'long', 'ins'];

/**
 * Where should I go? Emergency check first (911 reachable at any text size), then four quick
 * one-tap questions, then the Cost Ladder: the best place, about what it costs, and one button
 * that does the thing. 911 and 988 stay pinned at the bottom the whole time.
 */
export default function Triage() {
  const c = useTheme();
  const t = useT();
  const doctor = usePromise('doctor');
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const title = useRef<View>(null);
  const [dockH, setDockH] = useState(96);
  const [step, setStep] = useState<Step>('red');
  const [prob, setProb] = useState<string>();
  const [age, setAge] = useState<Age>();
  const [long, setLong] = useState<Long>();
  const [ins, setIns] = useState<Ins>();
  const [tele, setTele] = useState(false);
  const [night] = useState(() => isNight());

  const problem = PROBLEMS.find((p) => p.id === prob);
  const places = problem?.places ?? [];
  const best: CareId = places.find((p) => openNow(p)) ?? places[0] ?? 'tele';
  const morning = !openNow(best);

  // Each new question starts at the top, and VoiceOver moves to its title.
  useEffect(() => {
    scroll.current?.scrollTo({ y: 0, animated: false });
    const id = setTimeout(() => {
      if (title.current && Platform.OS !== 'web') AccessibilityInfo.sendAccessibilityEvent(title.current as never, 'focus');
    }, 400);
    return () => clearTimeout(id);
  }, [step]);

  // The win: remember it for "How did it go?" on Home, and say it out loud.
  useEffect(() => {
    if (step !== 'result' || !problem) return;
    saveTriage(problem.id, best);
    success();
    AccessibilityInfo.announceForAccessibility(t('doctor.announce', { place: t(PLACE_NAME[best]), cost: costText(best, t) }));
  }, [step, problem, best, t]);

  const go = (s: Step) => {
    setTele(false);
    setStep(s);
  };
  const back = () => go(step === 'problem' ? 'red' : step === 'result' ? 'ins' : QUESTIONS[QUESTIONS.indexOf(step) - 1]);
  const restart = () => {
    setProb(undefined);
    setAge(undefined);
    setLong(undefined);
    setIns(undefined);
    go('red');
  };

  const header = (n: number) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
      <GlassButton title={t('doctor.back')} variant="glass" icon="chevron.left" onPress={back} testID="triage-back" />
      <Text style={{ color: c.textSecondary, fontSize: 15, fontWeight: '600' }}>{t('doctor.questionOf', { n, count: QUESTIONS.length })}</Text>
    </View>
  );

  const ask = <T extends string>(key: MessageKey, n: number, opts: [T, MessageKey][], value: T | undefined, set: (v: T) => void, next: Step) => (
    <>
      {header(n)}
      <QuestionTitle ref={title}>{t(key)}</QuestionTitle>
      <View style={{ gap: 10 }}>
        {opts.map(([id, label]) => (
          <BigOption
            key={id}
            testID={`triage-opt-${id}`}
            label={t(label)}
            selected={value === id}
            onPress={() => {
              set(id);
              go(next);
            }}
          />
        ))}
      </View>
    </>
  );

  let body: React.ReactNode;
  if (step === 'red') {
    body = (
      <>
        <QuestionTitle ref={title}>{t('safety.firstCheck')}</QuestionTitle>
        <BigOption tone="danger" testID="triage-yes-911" label={t('safety.yesCall911')} onPress={() => Linking.openURL('tel:911').catch(() => {})} />
        <BigOption testID="triage-fast" label={t('fast.sheetRow')} onPress={() => router.push('/tools/fast' as never)} />
        <Text style={{ color: c.text, fontSize: 15, lineHeight: 21 }}>{t('safety.erByLaw')}</Text>
        <BigOption testID="triage-no" label={t('safety.noneOfThese')} onPress={() => go('problem')} />
        <Card>
          <Text accessibilityRole="header" style={{ color: c.text, fontWeight: '800', fontSize: 17 }}>
            {t('doctor.signsTitle')}
          </Text>
          <Bullets items={RED.map((k) => t(k))} />
        </Card>
        <Text style={{ color: c.text, fontSize: 15, lineHeight: 21 }}>{t('safety.crisisLine')}</Text>
        <GlassButton title={t('safety.callPoisonControl')} variant="glass" icon="phone.fill" onPress={() => openLink('tel:18002221222')} />
        <Muted>{t('doctor.intro')}</Muted>
      </>
    );
  } else if (step === 'problem') {
    body = (
      <>
        {header(1)}
        <QuestionTitle ref={title}>{t('doctor.qProblem')}</QuestionTitle>
        <View style={{ gap: 10 }}>
          {PROBLEMS.map((p) => (
            <BigOption
              key={p.id}
              testID={`triage-problem-${p.id}`}
              label={t(p.label)}
              selected={prob === p.id}
              onPress={() => {
                setProb(p.id);
                go('age');
              }}
            />
          ))}
        </View>
      </>
    );
  } else if (step === 'age') {
    body = ask<Age>('doctor.qAge', 2, [['baby', 'doctor.ageBaby'], ['child', 'doctor.ageChild'], ['adult', 'doctor.ageAdult'], ['senior', 'doctor.ageSenior']], age, setAge, 'long');
  } else if (step === 'long') {
    body = ask<Long>('doctor.qLong', 3, [['today', 'doctor.longToday'], ['days', 'doctor.longDays'], ['week', 'doctor.longWeek']], long, setLong, 'ins');
  } else if (step === 'ins') {
    body = ask<Ins>('doctor.qIns', 4, [['yes', 'doctor.yes'], ['no', 'doctor.no'], ['unsure', 'doctor.notSure']], ins, setIns, 'result');
  } else {
    // The Cost Ladder: every place that fits, plus the ER as the anchor, cheapest first.
    const ladder = [...new Set<CareId>([...places, 'er'])].sort((a, b) => CARE_COSTS[a].low - CARE_COSTS[b].low);
    const placeName = t(PLACE_NAME[best]);
    const cost = costText(best, t);
    const action: Record<CareId, [MessageKey, () => void]> = {
      tele: ['doctor.actTele', () => setTele((v) => !v)],
      urgent: [night ? 'doctor.actUrgentNight' : 'doctor.actUrgent', () => openMaps(night ? 'urgent care open now' : 'urgent care')],
      retail: ['doctor.actRetail', () => openMaps('walk-in clinic pharmacy')],
      chc: ['doctor.actChc', () => openLink('https://findahealthcenter.hrsa.gov/')],
      pharm: ['doctor.actPharm', () => openMaps('pharmacy')],
      er: ['safety.goToEr', () => openMaps('emergency room')],
    };
    const [actKey, act] = action[best];
    body = (
      <>
        <GlassButton title={t('doctor.back')} variant="glass" icon="chevron.left" onPress={back} style={{ alignSelf: 'flex-start' }} />
        <View style={{ gap: 6 }}>
          <Text style={{ color: doctor.accent, fontSize: 15, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.5 }}>{t('doctor.bestForYou')}</Text>
          <QuestionTitle ref={title}>{t(morning ? 'doctor.heroMorning' : 'doctor.hero', { place: placeName, cost })}</QuestionTitle>
        </View>
        {night ? <Text style={{ color: c.text, fontSize: 16, lineHeight: 22, fontWeight: '600' }}>{t(places.includes('tele') ? 'doctor.nightOpen' : 'doctor.nightEr')}</Text> : null}
        {night && morning ? <Text style={{ color: c.text, fontSize: 16, lineHeight: 22 }}>{t('doctor.nightClinic')}</Text> : null}
        <Text style={{ color: c.text, fontSize: 16, lineHeight: 22 }}>{t('doctor.reassure')}</Text>
        <GlassButton testID="triage-act" title={t(actKey)} size="lg" icon={best === 'tele' ? 'video.fill' : 'map.fill'} onPress={act} />
        {tele ? <TelehealthOptions night={night} baby={age === 'baby'} insured={ins === 'yes'} /> : null}
        {age === 'baby' ? <Text style={{ color: c.danger, fontSize: 16, fontWeight: '700', lineHeight: 22 }}>{t('doctor.babyNote')}</Text> : null}
        {long === 'week' ? <Text style={{ color: c.text, fontSize: 16, lineHeight: 22 }}>{t('doctor.longNote')}</Text> : null}
        {ins === 'yes' ? <Text style={{ color: c.text, fontSize: 16, lineHeight: 22 }}>{t('doctor.insYesNote')}</Text> : null}
        {ins === 'no' && best !== 'chc' ? <Text style={{ color: c.text, fontSize: 16, lineHeight: 22 }}>{t('doctor.insNoNote')}</Text> : null}
        <CostBars
          testID="triage-ladder"
          title={t('doctor.chartTitle')}
          unit="$"
          accent={doctor.accent}
          best={ladder.indexOf(best)}
          bars={ladder.map((id) => ({
            label: t(PLACE_NAME[id]),
            value: CARE_COSTS[id].low,
            note:
              id === 'er'
                ? t('doctor.erNote')
                : [id === 'pharm' ? t('doctor.costFree') : t('doctor.usually', { range: `${fmt(CARE_COSTS[id].low, '$')}–${fmt(CARE_COSTS[id].high, '$')}` }), night && !openNow(id) ? t('doctor.closedNow') : '']
                    .filter(Boolean)
                    .join(' · '),
          }))}
          note={t('doctor.checked', { date: PRICES_CHECKED })}
        />
        <GlassButton title={t('doctor.findCare')} variant="glass" onPress={() => router.push('/tools/nearby')} />
        <GlassButton title={t('doctor.callScript')} variant="glass" onPress={() => router.push('/tools/call')} />
        <Card style={{ borderColor: c.danger }}>
          <Bullets title={t('doctor.erInstead')} color={c.danger} items={[t('doctor.erIfWorse'), t('doctor.erIfFluids'), t('doctor.erIfChild'), t('doctor.erIfWorried')]} />
        </Card>
        <Muted>{t('doctor.askPrice')}</Muted>
        <GlassButton title={t('doctor.startOver')} variant="glass" icon="arrow.counterclockwise" onPress={restart} />
        <NextSteps id="triage" />
      </>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: c.meshBase }}>
      <Stack.Screen options={{ title: t('doctor.screenTitle') }} />
      <Screen noTopInset scrollRef={scroll}>
        {body}
        <View style={{ height: dockH }} />
      </Screen>
      <SafetyDock full onHeight={setDockH} />
    </View>
  );
}

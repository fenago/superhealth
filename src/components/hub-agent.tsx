import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';

import { CiteChips } from '@/components/cite-chips';
import type { Cite } from '@/lib/graph';
import { AIAnswer, FeatureChips } from '@/components/ai-ui';
import { Icon } from '@/components/calm';
import { GlassCard } from '@/components/glass';
import { MicButton } from '@/components/mic-button';
import { RouteBox, RouteChips } from '@/components/route-box';
import { RedFlagCard } from '@/components/red-flag-card';
import { Chip, Disclosure } from '@/components/ui';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey, type TFn } from '@/i18n';
import { aiReady, useAI } from '@/lib/ai';
import { askAI } from '@/lib/ai-ask';
import { LearnedChip } from '@/components/care-ui';
import { learnFromExchange } from '@/lib/learn-exchange';
import { usePeople } from '@/lib/people';
import type { Feature } from '@/lib/features';
import { CARE_COSTS, costText, PRICES_CHECKED, TELE } from '@/lib/care-costs';
import { useLang } from '@/lib/i18n';
import { memoryContext } from '@/lib/memory';
import type { HubId } from '@/lib/needs';
import { chatSystem } from '@/lib/persona';
import { detectRedFlags, safetyNoteForAI, type RedFlag } from '@/lib/red-flags';
import { fmtMoney } from '@/lib/format';

const money = (n: number) => fmtMoney(n, undefined, { cents: false });

/**
 * What each hub's specialist knows, in English for the model (it answers in the app's language).
 * Prices come from the same tables the hub shows, so the agent and the screen never disagree.
 */
function hubBrief(hub: HubId): string {
  const c = CARE_COSTS;
  if (hub === 'doctor')
    return [
      'You are the "See a doctor" helper. The person likely has no insurance or too little.',
      "If the person's profile lists their own doctor (care team), that doctor comes first: suggest calling them or using their patient portal, by name. Offer a video visit only when they have no doctor, it's after hours and can't wait, or they ask for one.",
      `With no doctor of their own, the best first answer for most non-emergency problems: a video visit (telehealth), about ${money(c.tele.low)}–${money(c.tele.high)}, often open day and night (Amazon One Medical, Sesame, MDLIVE).`,
      `For a regular doctor by video, name Circle Medical first: from $${TELE.circleSelf} without insurance, takes many insurance plans (about $${TELE.circleIns} a visit on average), not Medicaid, 32 states.`,
      `Other options, cheaper to costlier: pharmacy advice (free); community health center ${money(c.chc.low)}–${money(c.chc.high)}, charges by income (sliding scale), weekdays; drugstore clinic ${money(c.retail.low)}–${money(c.retail.high)}; urgent care ${money(c.urgent.low)}–${money(c.urgent.high)}; ER ${money(c.er.low)} or more.`,
      `Prices are typical self-pay, checked ${PRICES_CHECKED}. In the app: "Find where to go" (triage) and "Care near me".`,
      'Emergency signs (chest pain, trouble breathing, stroke signs) always mean call 911. Never diagnose.',
    ].join('\n');
  if (hub === 'medicine')
    return [
      'You are the "Lower prices for the medicines you take" helper. The person likely has no insurance or too little.',
      'Ways to pay less: ask for the generic (often 80–90% less); free discount cards like GoodRx; Mark Cuban Cost Plus Drugs online; big stores’ $4 generic lists (about $4 for 30 days); 90-day supplies; community health center pharmacies; drug makers’ free-medicine programs for low income.',
      'In the app: "Find a lower price" checks prices for a medicine by name. Never tell anyone to stop or change a medicine; send dose questions to a pharmacist.',
    ].join('\n');
  return [
    'You are the "Get lab tests" helper. The person likely has no insurance or too little.',
    'Many common blood tests (A1C, cholesterol, kidney and liver panels, thyroid, vitamin D, CBC) can be ordered directly by the person, often $23–$63, no doctor visit, through Jason Health, Quest or Labcorp. Not only blood: urine tests (urinalysis), and at-home stool kits for colon cancer screening (FIT) from Quest and Labcorp.',
    'Name Jason Health (jasonhealth.com) first: you order online and walk in at a nearby lab, no extra lab fee; for example a yearly checkup panel (blood count, A1C, cholesterol, metabolic panel) is $56 (checked Dec 2026). Not in NY, NJ or RI. Quest and Labcorp OnDemand sell tests directly too.',
    'In the app: "Pick a test, see the price" and "Your value sits here" for results. Explain what a test measures and typical ranges; never diagnose from a value; suggest talking to a clinician about results.',
  ].join('\n');
}

const prefix = (hub: HubId) => hub as 'doctor' | 'medicine' | 'labs';
const key = (hub: HubId, k: string) => `${prefix(hub)}.${k}` as MessageKey;

/** The three things worth knowing, shown when the AI is off so the box is never dead. */
function facts(hub: HubId, t: TFn): string[] {
  if (hub === 'doctor')
    return [
      t('doctor.agentFact1', { tele: costText('tele', t) }),
      t('doctor.agentFact2', { chc: costText('chc', t) }),
      t('doctor.agentFact3', { urgent: costText('urgent', t), er: costText('er', t) }),
    ];
  return [t(key(hub, 'agentFact1')), t(key(hub, 'agentFact2')), t(key(hub, 'agentFact3'))];
}

/**
 * A specialist chat box on each hub ("Ask about seeing a doctor"): sample questions, text and mic,
 * answered with this hub's options and prices. With no AI turned on, it shows the hub's key facts
 * and a "Turn on AI" link instead. Red-flag words show the 911/988 card before any answer.
 */
export function HubAgent({ hub }: { hub: HubId }) {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const ai = useAI();
  const ready = aiReady(ai);
  const [q, setQ] = useState('');
  const [asked, setAsked] = useState('');
  const [cites, setCites] = useState<Cite[]>([]);
  const [answer, setAnswer] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [flag, setFlag] = useState<RedFlag | null>(null);
  const [actions, setActions] = useState<Feature[]>([]);
  const [learned, setLearned] = useState(0);
  const { active } = usePeople();

  const send = async (text: string) => {
    const said = text.trim();
    if (!said || busy) return;
    setQ('');
    setErr('');
    setAsked(said);
    setAnswer('');
    setCites([]);
    setActions([]);
    setLearned(0);
    const f = detectRedFlags(said);
    setFlag(f.level ? f : null);
    setBusy(true);
    try {
      // askAI adds the person's profile, this hub's specialist focus, app features and visuals.
      const out = await askAI({ text: said, hub, lang, onToken: setAnswer });
      setAnswer(out.text);
      setCites(out.cites);
      setActions(out.actions);
      // Profile facts from this exchange wait in the "I noticed" inbox for a yes.
      if (!f.level) learnFromExchange(active, said, out.text, { ref: `hub:${hub}` }).then(setLearned);
    } catch {
      setErr(t('doctor.agentError'));
    } finally {
      setBusy(false);
    }
  };

  return (
    // Compact: the mic at the top of every screen is the main way to ask. This box keeps the page's own
    // starter questions and one line to ask anything (not only this topic).
    <GlassCard testID={`hub-agent-${hub}`} gap={10}>
      <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
        {t(key(hub, 'agentTitle'))}
      </Text>

      {!ready ? (
        <View style={{ gap: 10 }} testID="hub-agent-off">
          {/* B-057: no AI on, so the words go to the right place by keyword (works offline). */}
          <RouteBox compact />
          {/* Folded, so the box stays small: tap to read. */}
          <Disclosure title={t('doctor.agentOffTitle')} testID="hub-agent-facts">
            {facts(hub, t).map((f) => (
              <View key={f} style={{ flexDirection: 'row', gap: 8 }}>
                <Text accessible={false} style={[Type.body, { color: c.textSecondary }]}>
                  •
                </Text>
                <Text style={[Type.body, { color: c.text, flex: 1 }]}>{f}</Text>
              </View>
            ))}
          </Disclosure>
          <Pressable
            testID="hub-agent-turn-on"
            accessibilityRole="link"
            accessibilityHint={t('doctor.agentTurnOnSub')}
            onPress={() => router.push('/tools/ai-settings')}
            hitSlop={8}
            style={{ minHeight: 44, justifyContent: 'center' }}>
            <Text style={[Type.headline, { color: c.link }]}>{t('doctor.agentTurnOn')} ›</Text>
            <Text style={[Type.footnote, { color: c.textSecondary }]}>{t('doctor.agentTurnOnSub')}</Text>
          </Pressable>
        </View>
      ) : (
        <View style={{ gap: 10 }}>
          {!asked ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {(['agentQ1', 'agentQ2', 'agentQ3'] as const).map((k) => (
                <Chip key={k} label={t(key(hub, k))} onPress={() => send(t(key(hub, k)))} />
              ))}
            </View>
          ) : (
            <Text style={[Type.headline, { color: c.text }]}>{asked}</Text>
          )}
          {flag ? <RedFlagCard flag={flag} /> : null}
          {asked ? <AIAnswer text={answer} busy={busy} /> : null}
          {asked && !busy ? <CiteChips cites={cites} /> : null}
          {!busy && actions.length ? <FeatureChips features={actions} /> : null}
          {!busy && learned ? <LearnedChip count={learned} personId={active} /> : null}
          {err ? <Text style={[Type.subheadline, { color: c.danger }]}>{err}</Text> : null}
          {err && asked ? <RouteChips text={asked} intro={t('steps.rOffline')} /> : null}
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
            <TextInput
              testID="hub-agent-input"
              value={q}
              onChangeText={setQ}
              placeholder={t('doctor.agentAskAnything')}
              placeholderTextColor={c.textSecondary}
              accessibilityLabel={t(key(hub, 'agentTitle'))}
              multiline
              returnKeyType="send"
              submitBehavior="blurAndSubmit"
              onSubmitEditing={() => send(q)}
              style={{
                flex: 1,
                minWidth: 0,
                minHeight: 44,
                maxHeight: 120,
                paddingHorizontal: 14,
                paddingVertical: 10,
                borderWidth: 0.5,
                borderColor: c.glassStroke,
                borderRadius: Radius.card,
                backgroundColor: c.glassFillOpaque,
                color: c.text,
                fontSize: 17,
              }}
            />
            {q.trim() ? (
              <Pressable
                testID="hub-agent-send"
                accessibilityRole="button"
                accessibilityLabel={t('doctor.agentSend')}
                accessibilityState={{ disabled: busy }}
                disabled={busy}
                onPress={() => send(q)}
                style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: c.primary, opacity: busy ? 0.5 : 1 }}>
                <Icon sf="arrow.up" size={20} color={c.onPrimary} />
              </Pressable>
            ) : (
              <MicButton lang={lang} onText={(said) => send(said)} onRedFlag={(f) => setFlag(f)} />
            )}
          </View>
        </View>
      )}
    </GlassCard>
  );
}

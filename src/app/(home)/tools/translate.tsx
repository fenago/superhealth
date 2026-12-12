import { router } from 'expo-router';
import * as Speech from 'expo-speech';
import { useEffect, useRef, useState } from 'react';
import { ScrollView, Switch, Text, View } from 'react-native';

import { AIGate } from '@/components/ai-ui';
import { GlassButton, GlassCard } from '@/components/glass';
import { Chip, Muted, Screen } from '@/components/ui';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { runAI } from '@/lib/ai';
import { ingest } from '@/lib/graph';
import { track } from '@/lib/progress';
import { useLang } from '@/lib/i18n';
import { useTranscriber } from '@/lib/voice';

type L = { id: string; name: string; native: string; stt: string; tts?: string };
const LANGS: L[] = [
  { id: 'en', name: 'English', native: 'English', stt: 'en-US', tts: 'en-US' },
  { id: 'es', name: 'Spanish', native: 'Español', stt: 'es-US', tts: 'es-US' },
  { id: 'ht', name: 'Haitian Creole', native: 'Kreyòl', stt: 'fr-FR' },
  { id: 'pt', name: 'Portuguese', native: 'Português', stt: 'pt-BR', tts: 'pt-BR' },
  { id: 'vi', name: 'Vietnamese', native: 'Tiếng Việt', stt: 'vi-VN', tts: 'vi-VN' },
  { id: 'zh', name: 'Chinese (Mandarin)', native: '中文', stt: 'zh-CN', tts: 'zh-CN' },
  { id: 'ar', name: 'Arabic', native: 'العربية', stt: 'ar-SA', tts: 'ar-SA' },
  { id: 'fr', name: 'French', native: 'Français', stt: 'fr-FR', tts: 'fr-FR' },
  { id: 'ru', name: 'Russian', native: 'Русский', stt: 'ru-RU', tts: 'ru-RU' },
  { id: 'tl', name: 'Tagalog', native: 'Tagalog', stt: 'fil-PH', tts: 'fil-PH' },
  { id: 'ko', name: 'Korean', native: '한국어', stt: 'ko-KR', tts: 'ko-KR' },
];
const byId = (id: string) => LANGS.find((l) => l.id === id) ?? LANGS[0];

type Turn = { who: 'me' | 'them'; said: string; meant: string; t: number };

/** Two-way medical conversation translator: you and your doctor or caregiver, each in your own language. */
export default function Translate() {
  const c = useTheme();
  const { lang } = useLang();
  const tr = useTranscriber('en');
  const [mine, setMine] = useState<string>(lang === 'en' ? 'es' : lang);
  const [theirs, setTheirs] = useState<string>('en');
  const [speaker, setSpeaker] = useState<'me' | 'them' | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const [face, setFace] = useState(true);
  const [speak, setSpeak] = useState(true);
  const [saved, setSaved] = useState(false);
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);

  useEffect(
    () => () => {
      Speech.stop();
    },
    [],
  );

  const listen = async (who: 'me' | 'them') => {
    Speech.stop();
    tr.setText('');
    setSpeaker(who);
    await tr.start(byId(who === 'me' ? mine : theirs).stt);
  };

  const done = async () => {
    const who = speaker;
    tr.stop();
    setSpeaker(null);
    const said = (tr.text + ' ' + tr.partial).trim();
    if (!who || !said) return;
    const from = byId(who === 'me' ? mine : theirs);
    const to = byId(who === 'me' ? theirs : mine);
    setBusy(true);
    try {
      const recent = turns.slice(-4).map((x) => `${x.who === 'me' ? 'Patient' : 'Clinician'}: ${x.who === 'me' ? x.meant : x.said}`).join('\n');
      const out = await runAI(
        [
          {
            type: 'text',
            text: `You are a careful medical interpreter between a patient and a doctor or caregiver.
Translate what the ${who === 'me' ? 'patient' : 'doctor or caregiver'} just said from ${from.name} into ${to.name}.
Keep medicine names, doses, numbers, times and body parts exactly right. Keep the speaker's meaning and tone; don't add advice or explanations. Use plain, natural words.
${recent ? `Conversation so far (for context):\n${recent}\n` : ''}
Reply with ONLY the ${to.name} translation.

They said: "${said}"`,
          },
        ],
        undefined,
        undefined,
        undefined,
        { tools: false },
      );
      const meant = out.replace(/^["“]|["”]$/g, '').trim();
      setTurns((x) => [...x, { who, said, meant, t: Date.now() }]);
      if (!turns.length) track('translate');
      setSaved(false);
      if (speak && to.tts) Speech.speak(meant, { language: to.tts, rate: 0.92 });
      setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 50);
    } finally {
      setBusy(false);
      tr.setText('');
    }
  };

  const transcript = () =>
    turns.map((x) => (x.who === 'me' ? `Patient (${byId(mine).name}): ${x.said}\n  → ${x.meant}` : `Clinician (${byId(theirs).name}): ${x.said}\n  → ${x.meant}`)).join('\n');

  const saveIt = async () => {
    // English side of each turn goes into the visit notes and the knowledge graph.
    const english = turns.map((x) => {
      const en = (x.who === 'me' ? theirs : mine) === 'en' ? x.meant : x.said;
      return `${x.who === 'me' ? 'Patient' : 'Clinician'}: ${en}`;
    });
    ingest(transcript(), 'translated conversation', `Conversation on ${new Date().toLocaleDateString()}`);
    setSaved(true);
    router.push({ pathname: '/tools/visit', params: { text: english.join('\n') } });
  };

  const side = (who: 'me' | 'them', flip?: boolean) => {
    const l = byId(who === 'me' ? mine : theirs);
    const active = speaker === who;
    const last = [...turns].reverse().find((x) => x.who !== who);
    return (
      <GlassCard key={who} gap={10} tint={who === 'me' ? 'primary' : 'accent'} style={flip ? { transform: [{ rotate: '180deg' }] } : undefined}>
        <Text style={[Type.caption1, { color: c.textSecondary }]}>{who === 'me' ? 'YOU' : 'DOCTOR OR CAREGIVER'} · {l.native}</Text>
        {last ? <Text style={[Type.title3, { color: c.text }]}>{last.meant}</Text> : <Muted>{who === 'me' ? 'Tap and speak in your language.' : `Tap and speak in ${l.name}.`}</Muted>}
        {active ? <Text style={[Type.callout, { color: c.text, fontStyle: 'italic' }]}>{(tr.text + ' ' + tr.partial).trim() || '…'}</Text> : null}
        <GlassButton
          testID={`talk-${who}`}
          title={active ? '✓ Done, translate' : who === 'me' ? `🎙️ Hablar / Speak (${l.native})` : `🎙️ Speak (${l.native})`}
          variant={active ? 'human' : 'primary'}
          size="lg"
          onPress={active ? done : () => listen(who)}
          disabled={busy || (speaker !== null && !active)}
        />
      </GlassCard>
    );
  };

  return (
    <Screen noTopInset>
      <AIGate>
        <Muted style={{ fontSize: 15.5 }}>
          Speak in your own language and the phone says it in the other person’s. Put the phone between you. Translated on your phone with the on-phone AI.
        </Muted>

        <GlassCard gap={8}>
          <Text style={[Type.subheadline, { color: c.text, fontWeight: '700' }]}>My language</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {LANGS.map((l) => (
              <Chip key={l.id} label={l.native} selected={mine === l.id} onPress={() => setMine(l.id)} />
            ))}
          </View>
          <Text style={[Type.subheadline, { color: c.text, fontWeight: '700' }]}>Their language</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {LANGS.map((l) => (
              <Chip key={l.id} label={l.native} selected={theirs === l.id} onPress={() => setTheirs(l.id)} />
            ))}
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Muted>Face to face (their side upside down)</Muted>
            <Switch value={face} onValueChange={setFace} />
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Muted>Read translations out loud</Muted>
            <Switch value={speak} onValueChange={setSpeak} />
          </View>
        </GlassCard>

        {!tr.available ? <Muted>Voice needs the full app on an iPhone. You can still type in chat.</Muted> : null}
        {tr.error ? <Muted style={{ color: c.danger }}>{tr.error}</Muted> : null}

        {side('them', face)}
        {busy ? <Muted style={{ textAlign: 'center' }}>Translating…</Muted> : null}
        {side('me')}

        {turns.length ? (
          <GlassCard gap={8}>
            <Text style={[Type.headline, { color: c.text }]}>Conversation</Text>
            <ScrollView ref={scroll} style={{ maxHeight: 320 }} nestedScrollEnabled>
              {turns.map((x) => (
                <View key={x.t} style={{ marginBottom: 10, padding: 10, borderRadius: Radius.md, backgroundColor: x.who === 'me' ? c.primarySoft : c.accentSoft }}>
                  <Text style={[Type.caption1, { color: c.textSecondary }]}>{x.who === 'me' ? 'You' : 'Doctor or caregiver'}</Text>
                  <Text style={[Type.subheadline, { color: c.text }]}>{x.said}</Text>
                  <Text style={[Type.subheadline, { color: c.text, fontWeight: '700' }]}>→ {x.meant}</Text>
                </View>
              ))}
            </ScrollView>
            <GlassButton title={saved ? 'Saved ✓' : '📝 Save and make a visit summary'} onPress={saveIt} />
          </GlassCard>
        ) : null}

        <GlassCard tint="danger" gap={6}>
          <Text style={[Type.subheadline, { color: c.text, fontWeight: '700' }]}>You have a right to a free interpreter</Text>
          <Muted style={{ fontSize: 14 }}>
            Hospitals and clinics that take Medicare or Medicaid must give you a qualified interpreter at no cost. Ask for one for anything serious: a diagnosis, surgery, consent forms or a new treatment. Say: “I need an interpreter, please.” / “Necesito un intérprete, por favor.”
          </Muted>
          <Muted style={{ fontSize: 12.5 }}>✨ AI translation can make mistakes. Repeat back doses and instructions to be sure.</Muted>
        </GlassCard>
      </AIGate>
    </Screen>
  );
}

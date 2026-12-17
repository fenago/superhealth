import AsyncStorage from '@/lib/store';
import { Directory, File, Paths } from 'expo-file-system';
import { useEffect, useState } from 'react';
import { Image, Platform, Pressable, Text, View } from 'react-native';

import { AIGate, pickPhoto } from '@/components/ai-ui';
import { FadeIn, GlassButton, GlassCard } from '@/components/glass';
import { Markdown } from '@/components/markdown';
import { SavedToRecord } from '@/components/saved-to-record';
import { Field } from '@/components/tool-ui';
import { Muted, Screen } from '@/components/ui';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { aiState, runAI, usingCloud } from '@/lib/ai';
import { dbAvailable } from '@/lib/db';
import { activeId } from '@/lib/people';
import { track } from '@/lib/progress';
import { isSensitiveName } from '@/lib/sensitive';
import { hideSensitiveFor } from '@/lib/sensitive-cloud';
import type { RecordState } from '@/lib/readings';
import { celebrate } from '@/lib/wins';

type Entry = { t: number; uri: string; note: string };
const key = () => `hsl-journal-${activeId()}`;

async function load(): Promise<Entry[]> {
  const s = await AsyncStorage.getItem(key()).catch(() => null);
  const list: Entry[] = s ? JSON.parse(s) : [];
  // The app's folder has a new path after an update, a new phone or a restore: look the photo up by its name.
  if (Platform.OS !== 'web') for (const e of list) if (e.uri.includes('/journal/')) e.uri = new File(Paths.document, 'journal', e.uri.split('/').pop()!).uri;
  return list;
}
async function store(list: Entry[]) {
  await AsyncStorage.setItem(key(), JSON.stringify(list));
}

/** Keep the photo in the app's own folder so it lasts. */
async function keep(uri: string): Promise<string> {
  if (Platform.OS === 'web') return uri;
  const dir = new Directory(Paths.document, 'journal');
  dir.create({ intermediates: true, idempotent: true });
  const dest = new File(dir, `${Date.now()}.jpg`);
  await new File(uri).copy(dest);
  return dest.uri;
}

/** A dated photo journal for a rash, wound, mole or swelling, with an AI side-by-side comparison. */
export default function Journal() {
  const c = useTheme();
  const tr = useT();
  const [list, setList] = useState<Entry[]>([]);
  const [note, setNote] = useState('');
  const [a, setA] = useState<number | null>(null);
  const [b, setB] = useState<number | null>(null);
  const [answer, setAnswer] = useState('');
  const [busy, setBusy] = useState(false);
  const [rec, setRec] = useState<RecordState>(null);

  useEffect(() => {
    load().then((l) => {
      setList(l);
      if (l.length >= 2) {
        setA(l[l.length - 2].t);
        setB(l[l.length - 1].t);
      }
    });
  }, []);

  const add = async (from: 'camera' | 'library') => {
    const p = await pickPhoto(from);
    if (!p) return;
    const uri = await keep(p.uri).catch(() => p.uri);
    const next = [...list, { t: Date.now(), uri, note: note.trim() }];
    setList(next);
    // The list is kept in the health record (the entries table: My Care, "Skin and healing photos").
    const ok = await store(next).then(
      () => true,
      () => false,
    );
    setRec(ok ? (dbAvailable ? 'saved' : null) : 'failed');
    if (!ok) return;
    setNote('');
    if (next.length >= 2) {
      setA(next[next.length - 2].t);
      setB(next[next.length - 1].t);
    }
    celebrate(tr('toolsb.jrnSaved'), '📸');
    track('journal');
  };

  const remove = async (t: number) => {
    const e = list.find((x) => x.t === t);
    const next = list.filter((x) => x.t !== t);
    setList(next);
    await store(next);
    if (e && Platform.OS !== 'web') {
      try {
        new File(e.uri).delete();
      } catch {}
    }
    if (a === t) setA(null);
    if (b === t) setB(null);
  };

  const ea = list.find((x) => x.t === a);
  const eb = list.find((x) => x.t === b);

  const compare = async () => {
    if (!ea || !eb) return;
    setBusy(true);
    setAnswer('');
    try {
      const days = Math.round((eb.t - ea.t) / 86_400_000);
      // A note naming a private condition stays on the phone when a cloud AI (own key) is kept from sensitive results (sensitive-cloud.ts).
      const hide = hideSensitiveFor(usingCloud(aiState()));
      const note = (n: string) => (hide && isSensitiveName(n) ? '(private note kept on the phone)' : n);
      const b64 = async (u: string) => (Platform.OS === 'web' ? undefined : await new File(u).base64().catch(() => undefined));
      const out = await runAI(
        [
          { type: 'image', path: ea.uri, base64: await b64(ea.uri) },
          { type: 'image', path: eb.uri, base64: await b64(eb.uri) },
          {
            type: 'text',
            text: `Two photos of the same area of skin, taken ${days} day(s) apart (first: "${note(ea.note)}", second: "${note(eb.note)}").
Describe neutrally what looks different between the first and the second: size, color, redness, swelling, edges, any crusting or drainage. Say "looks about the same" when it does. Do NOT diagnose.
Then list the warning signs that mean see a doctor soon (spreading redness, warmth, pus, red streaks, fever, a mole that changes shape or color, a wound not healing after 2 weeks) and say to call 911 for severe pain, fast swelling or trouble breathing. Short bullets.`,
          },
        ],
        (so) => setAnswer(so),
        undefined,
        undefined,
        { tools: false, photos: 'scene' },
      );
      setAnswer(out);
    } finally {
      setBusy(false);
    }
  };

  const pickSlot = (t: number) => {
    if (a === t || b === t) return;
    if (a == null || (b != null && t < (a ?? 0))) setA(t);
    else setB(t);
  };

  return (
    <Screen noTopInset>
      <FadeIn index={0} style={{ gap: 6 }}>
        <Text accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
          {tr('toolsb.jrnTitle')}
        </Text>
        <Muted style={{ fontSize: 15.5 }}>
          {tr('toolsb.jrnIntro')}
        </Muted>
      </FadeIn>

      <GlassCard gap={10}>
        <Field testID="journal-note" value={note} onChangeText={setNote} placeholder={tr('toolsb.jrnNotePh')} />
        <GlassButton testID="journal-camera" title={tr('toolsb.jrnTake')} icon="camera.fill" onPress={() => add('camera')} />
        <GlassButton title={tr('toolsb.jrnChoose')} variant="glass" onPress={() => add('library')} />
        <SavedToRecord state={rec} testID="journal-saved" />
        <Muted style={{ fontSize: 12.5 }}>{tr('toolsb.jrnTip')}</Muted>
      </GlassCard>

      {ea && eb ? (
        <GlassCard gap={10} tint="accent">
          <Text style={[Type.headline, { color: c.text }]}>{tr('toolsb.jrnSideBySide')}</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {[ea, eb].map((e) => (
              <View key={e.t} style={{ flex: 1, gap: 4 }}>
                <Image source={{ uri: e.uri }} style={{ width: '100%', aspectRatio: 1, borderRadius: Radius.md }} accessibilityIgnoresInvertColors />
                <Text style={[Type.caption1, { color: c.textSecondary }]}>{new Date(e.t).toLocaleDateString()}</Text>
              </View>
            ))}
          </View>
          <AIGate>
            <GlassButton testID="journal-compare" title={busy ? tr('toolsb.jrnComparing') : tr('toolsb.jrnWhatChanged')} onPress={compare} disabled={busy} />
          </AIGate>
          {answer ? <Markdown text={answer} busy={busy} /> : null}
          {answer && !busy ? <Muted style={{ fontSize: 12 }}>{tr('toolsb.jrnAiNote')}</Muted> : null}
        </GlassCard>
      ) : null}

      {list.length ? (
        <GlassCard gap={8}>
          <Text style={[Type.headline, { color: c.text }]}>{tr('toolsb.jrnAll', { n: list.length })}</Text>
          <Muted style={{ fontSize: 13 }}>{tr('toolsb.jrnTapTwo')}</Muted>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {[...list].reverse().map((e) => (
              <Pressable key={e.t} onPress={() => pickSlot(e.t)} onLongPress={() => remove(e.t)} accessibilityRole="button" accessibilityLabel={tr('toolsb.jrnPhotoA11y', { date: new Date(e.t).toLocaleDateString() })}>
                <Image
                  source={{ uri: e.uri }}
                  style={{ width: 96, height: 96, borderRadius: Radius.sm, borderWidth: a === e.t || b === e.t ? 3 : 0, borderColor: c.accent }}
                  accessibilityIgnoresInvertColors
                />
                <Text style={[Type.caption2, { color: c.textSecondary }]}>{new Date(e.t).toLocaleDateString()}</Text>
              </Pressable>
            ))}
          </View>
          <Muted style={{ fontSize: 12.5 }}>{tr('toolsb.jrnLongPress')}</Muted>
        </GlassCard>
      ) : null}
    </Screen>
  );
}

import { router } from 'expo-router';
import { useState } from 'react';
import { Text, TextInput, View } from 'react-native';

import { GlassButton, GlassCard } from '@/components/glass';
import { MicButton } from '@/components/mic-button';
import { RedFlagCard } from '@/components/red-flag-card';
import { Chip } from '@/components/ui';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type TFn } from '@/i18n';
import { useLang } from '@/lib/i18n';
import { openVoiceMode } from '@/lib/voice-mode';
import { useMemory } from '@/lib/memory';
import { detectRedFlags, type RedFlag } from '@/lib/red-flags';
import { DOOR_ROUTES, routeWords, type WordRoute } from '@/lib/route-words';
import { splitMeds } from '@/lib/rx';

/** The chip text for one route: "Where to go for “sore throat”", "Lower price for metformin". */
export function routeLabel(t: TFn, r: WordRoute, door = false): string {
  if (door) return t(r.kind === 'triage' ? 'steps.rDoorDoctor' : r.kind === 'cheaper' ? 'steps.rDoorMedicine' : 'steps.rDoorLabs');
  if (r.kind === 'triage') return t('steps.rTriage', { w: r.matched });
  if (r.kind === 'telehealth') return t('steps.rTele');
  if (r.kind === 'cheaper') return r.q ? t('steps.rCheaper', { w: r.q.charAt(0).toUpperCase() + r.q.slice(1) }) : t('steps.rCheaperPlain');
  return r.test ? t('steps.rLabs', { w: t(`labs.t_${r.test}`) }) : t('steps.rLabsPlain');
}

/** The person's own medicine names, so "my lisinopril" routes even if it's not on the common list. */
function useOwnMeds(): string[] {
  const mem = useMemory();
  return [...splitMeds(mem.form.meds ?? ''), ...mem.facts.filter((f) => f.kind === 'med').map((f) => f.text)];
}

/** Tappable chips for where these words go; the three doors when nothing matched. */
export function RouteChips({ text, intro }: { text: string; intro?: string }) {
  const c = useTheme();
  const t = useT();
  const meds = useOwnMeds();
  const found = routeWords(text, { meds });
  const list = found.length ? found : DOOR_ROUTES;
  return (
    <View style={{ gap: 8 }} testID="route-chips">
      <Text style={[Type.subheadline, { color: c.textSecondary }]}>{intro ?? (found.length ? t('steps.rFound') : t('steps.rNone'))}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {list.map((r) => (
          <Chip key={r.href} label={routeLabel(t, r, !found.length)} onPress={() => router.push(r.href as never)} />
        ))}
      </View>
    </View>
  );
}

/**
 * B-057: "Ask anything" without AI. A text box (and mic) that sends the words to the right promise
 * by keyword rules (src/lib/route-words.ts): symptoms to Where to go now, a medicine to Lower
 * prices, lab words to Get lab tests, doctor words to a video visit. Works offline. Emergency and
 * crisis words show the 911/988 card first.
 */
/** `voiceLongPress`: holding the mic starts hands-free voice (the Ask tab). */
export function RouteBox({ initial = '', compact, voiceLongPress }: { initial?: string; compact?: boolean; voiceLongPress?: boolean }) {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const [q, setQ] = useState(initial);
  const [asked, setAsked] = useState(initial.trim());
  const [flag, setFlag] = useState<RedFlag | null>(() => {
    const f = initial.trim() ? detectRedFlags(initial) : null;
    return f?.level ? f : null;
  });

  const go = (text: string) => {
    const said = text.trim();
    if (!said) return;
    const f = detectRedFlags(said);
    setFlag(f.level ? f : null);
    setAsked(said);
  };

  const box = (
    <View style={{ gap: 12 }} testID="route-box">
      <View style={{ gap: 2 }}>
        <Text accessibilityRole="header" style={[compact ? Type.headline : Type.title3, { color: c.text }]}>
          {t('steps.rTitle')}
        </Text>
        <Text style={[Type.subheadline, { color: c.textSecondary }]}>{t('steps.rSub')}</Text>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
        <TextInput
          testID="route-input"
          value={q}
          onChangeText={setQ}
          placeholder={t('steps.rPlaceholder')}
          placeholderTextColor={c.textSecondary}
          accessibilityLabel={t('steps.rTitle')}
          returnKeyType="search"
          submitBehavior="blurAndSubmit"
          onSubmitEditing={() => go(q)}
          style={{
            flex: 1,
            minWidth: 0,
            minHeight: 48,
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
        <MicButton
          lang={lang}
          onRedFlag={(f) => setFlag(f)}
          onText={(said) => {
            setQ(said);
            go(said);
          }}
          onLongPress={voiceLongPress ? openVoiceMode : undefined}
          longPressHint={voiceLongPress ? t('voice.micLongHint') : undefined}
        />
      </View>
      <GlassButton testID="route-go" title={t('steps.rGo')} icon="arrow.right" onPress={() => go(q)} disabled={!q.trim()} />
      {flag ? <RedFlagCard flag={flag} /> : null}
      {asked ? <RouteChips text={asked} /> : null}
    </View>
  );
  return compact ? box : <GlassCard gap={12}>{box}</GlassCard>;
}

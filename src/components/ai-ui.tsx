import { Markdown } from '@/components/markdown';
import { router } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Image, Pressable, Text, View } from 'react-native';

import { Button, Card, H, Muted } from '@/components/ui';
import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { SuperHealthAICard } from '@/components/ai-cloud-card';
import { useT } from '@/i18n';
import { aiDownloaded, aiReady, aiSupported, cloudProvider, MODEL, startAI, useAI } from '@/lib/ai';
import { aiCloudAvailable } from '@/lib/ai-cloud';
import { polishAnswer } from '@/lib/ai-format';
import { PLACE_NAME } from '@/lib/care-costs';

/**
 * Until an AI can answer, shows "Turn on your AI helper" with two choices (docs/ai-v2.md):
 * Super Health AI (works right away, after a plain consent card) or Private mode (on the phone,
 * a Wi-Fi download). If Private mode was downloaded before, it loads straight away.
 */
export function AIGate({ children }: { children: ReactNode }) {
  const c = useTheme();
  const t = useT();
  const ai = useAI();
  const supported = aiSupported();
  const [asking, setAsking] = useState(false);

  useEffect(() => {
    // If the model was downloaded before, load it straight away (no big download).
    if (supported && ai.status === 'off') aiDownloaded().then((d) => {
      if (d) startAI();
    });
  }, [supported, ai.status]);

  if (aiReady(ai)) return <>{children}</>;
  const pct = Math.round(ai.progress * 100);
  const size = MODEL.sizeGB;
  return (
    <Card testID="ai-setup">
      <H level={3}>{t('ai.setupTitle')}</H>
      <Muted>{t('ai.setupBody')}</Muted>
      {aiCloudAvailable ? (
        asking ? (
          <SuperHealthAICard onDone={() => setAsking(false)} />
        ) : (
          <View style={{ gap: 4 }}>
            <Button testID="ai-use-cloud" title={t('ai.useCloud')} onPress={() => setAsking(true)} />
            <Muted style={{ fontSize: 13 }}>{t('ai.useCloudSub')}</Muted>
          </View>
        )
      ) : null}
      {supported ? (
        <View style={{ gap: 6 }}>
          <Text style={{ color: c.text, fontSize: 16, fontWeight: '700' }}>{t('ai.usePrivate')}</Text>
          <Muted style={{ fontSize: 13 }}>{t('ai.usePrivateSub', { size })}</Muted>
          {ai.status === 'downloading' ? (
            <View style={{ gap: 6 }}>
              <View
                accessible
                accessibilityRole="progressbar"
                accessibilityValue={{ min: 0, max: 100, now: pct }}
                style={{ height: 12, borderRadius: Radius.pill, backgroundColor: c.backgroundElement, overflow: 'hidden' }}>
                <View style={{ width: `${pct}%`, height: '100%', backgroundColor: c.primary }} />
              </View>
              <Muted>{t('ai.privateDownloading', { pct })}</Muted>
            </View>
          ) : ai.status === 'loading' ? (
            <Muted>{t('ai.privateLoading')}</Muted>
          ) : (
            <>
              {ai.status === 'error' ? <Muted style={{ color: c.danger }}>{ai.error}</Muted> : null}
              <Button
                testID="ai-download"
                variant="ghost"
                title={ai.status === 'error' ? t('ai.tryAgain') : t('ai.privateDownload', { size })}
                onPress={startAI}
              />
            </>
          )}
        </View>
      ) : null}
      <Pressable testID="ai-add-key" accessibilityRole="button" onPress={() => router.push('/tools/ai-settings')} hitSlop={8}>
        <Text style={{ color: c.link, fontWeight: '700', fontSize: 14 }}>{t('ai.moreChoices')}</Text>
      </Pressable>
    </Card>
  );
}

/**
 * An AI answer, clearly labeled, with a way to report a bad answer. When the answer is complete,
 * code adds the visuals the model forgot and the safety lines it left out (lib/ai-format.ts).
 */
export function AIAnswer({ text, busy, title, emergency }: { text: string; busy?: boolean; title?: string; emergency?: boolean }) {
  const c = useTheme();
  const t = useT();
  const who = cloudProvider(useAI());
  const shown = useMemo(
    () =>
      busy || !text
        ? text
        : polishAnswer(text, {
            emergency,
            careLabel: (id) => t(PLACE_NAME[id]),
            careTitle: t('ai.careCostTitle'),
            notes: { meds: t('ai.safetyMeds'), diagnosis: t('ai.safetyDiagnosis') },
          }),
    [text, busy, emergency, t],
  );
  if (!text && !busy) return null;
  const by = who === 'superhealth' ? t('ai.aiByCloud') : who === 'google' ? t('ai.aiByGoogle') : t('ai.aiByPhone');
  return (
    <Card testID="ai-answer" style={{ borderColor: c.accent }}>
      {title ? <H level={3}>{title}</H> : null}
      {shown ? <Markdown text={shown} busy={busy} /> : <Text style={{ color: c.textSecondary, fontSize: 15.5 }}>Thinking…</Text>}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <Text style={{ color: c.textSecondary, fontSize: 12 }}>
          ✨ {by} · {t('ai.aiNotAdvice')}
        </Text>
        {!busy ? (
          <Pressable
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => router.push({ pathname: '/more/report', params: { where: 'AI answer', what: text.slice(0, 600) } })}>
            <Text style={{ color: c.link, fontSize: 13, fontWeight: '700' }}>Report this answer</Text>
          </Pressable>
        ) : null}
      </View>
    </Card>
  );
}

/** Take a photo or pick one from the library. Returns a file URI or null. */
export type Photo = { uri: string; base64?: string };
export async function pickPhoto(from: 'camera' | 'library'): Promise<Photo | null> {
  if (from === 'camera') {
    const p = await ImagePicker.requestCameraPermissionsAsync();
    if (!p.granted) return null;
  }
  // base64 is only used by a cloud AI (Super Health AI or Google); on-device Gemma reads the file directly.
  // quality 0.5 keeps a typical photo under the 2.5 MB Super Health AI limit; exif stays off (the default), so no location is sent.
  const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.5, allowsEditing: false, base64: true, exif: false };
  const r = from === 'camera' ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
  const a = r.canceled ? null : r.assets[0];
  return a ? { uri: a.uri, base64: a.base64 ?? undefined } : null;
}

export function PhotoButtons({ onPhoto, label = 'Take a photo' }: { onPhoto: (p: Photo) => void; label?: string }) {
  const go = async (from: 'camera' | 'library') => {
    const p = await pickPhoto(from);
    if (p) onPhoto(p);
  };
  return (
    <View style={{ flexDirection: 'row', gap: 8 }}>
      <Button title={label} onPress={() => go('camera')} style={{ flex: 1 }} />
      <Button title="Choose photo" variant="ghost" onPress={() => go('library')} style={{ flex: 1 }} />
    </View>
  );
}

export function PhotoPreview({ uri }: { uri: string }) {
  return <Image source={{ uri }} style={{ width: '100%', height: 220, borderRadius: Radius.md }} resizeMode="cover" accessibilityIgnoresInvertColors />;
}

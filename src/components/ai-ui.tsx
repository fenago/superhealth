import { Markdown } from '@/components/markdown';
import { router } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { useEffect, type ReactNode } from 'react';
import { Image, Pressable, Text, View } from 'react-native';

import { Button, Card, H, Muted } from '@/components/ui';
import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { aiDownloaded, aiReady, aiSupported, MODEL, startAI, useAI, usingCloud } from '@/lib/ai';
import { inExpoGo } from '@/lib/native';

/** Shows the setup card until Gemma is ready, then renders children. */
export function AIGate({ children }: { children: ReactNode }) {
  const c = useTheme();
  const ai = useAI();
  const supported = aiSupported();

  useEffect(() => {
    // If the model was downloaded before, load it straight away (no big download).
    if (supported && ai.status === 'off') aiDownloaded().then((d) => {
      if (d) startAI();
    });
  }, [supported, ai.status]);

  if (aiReady(ai)) return <>{children}</>;
  if (!supported) {
    return (
      <Card>
        <H level={3}>Turn on the AI helper</H>
        <Muted>
          {inExpoGo
            ? 'This test version can’t run the on-phone AI (the TestFlight app can). To talk to the AI here, add a free Google AI key. It takes about a minute.'
            : 'The on-phone AI needs an iPhone. You can still use the AI helper with a free Google AI key.'}
        </Muted>
        <Button testID="ai-add-key" title="Add a Google AI key" onPress={() => router.push('/tools/ai-settings')} />
      </Card>
    );
  }
  const pct = Math.round(ai.progress * 100);
  return (
    <Card testID="ai-setup">
      <H level={3}>Set up the on-device AI</H>
      <Muted>
        Super Health uses {MODEL.name}, Google’s open AI model, running entirely on your phone. Your questions and photos never leave the
        phone. It’s a one-time download of about {MODEL.sizeGB} GB, so use Wi-Fi.
      </Muted>
      {ai.status === 'downloading' ? (
        <View style={{ gap: 6 }}>
          <View style={{ height: 12, borderRadius: Radius.pill, backgroundColor: c.backgroundElement, overflow: 'hidden' }}>
            <View style={{ width: `${pct}%`, height: '100%', backgroundColor: c.primary }} />
          </View>
          <Muted>Downloading… {pct}%. You can keep using the app.</Muted>
        </View>
      ) : ai.status === 'loading' ? (
        <Muted>Getting the AI ready…</Muted>
      ) : (
        <>
          {ai.status === 'error' ? <Muted style={{ color: c.danger }}>{ai.error}</Muted> : null}
          <Button testID="ai-download" title={ai.status === 'error' ? 'Try again' : `Download (${MODEL.sizeGB} GB)`} onPress={startAI} />
        </>
      )}
      <Muted style={{ fontSize: 12.5 }}>Needs an iPhone 15 Pro or newer for best speed. You can remove it in More to free up space.</Muted>
      <Pressable accessibilityRole="button" onPress={() => router.push('/tools/ai-settings')} hitSlop={8}>
        <Text style={{ color: c.link, fontWeight: '700', fontSize: 14 }}>Pick a different size, or use your own Google AI key ›</Text>
      </Pressable>
    </Card>
  );
}

/** An AI answer, clearly labeled, with a way to report a bad answer. */
export function AIAnswer({ text, busy, title }: { text: string; busy?: boolean; title?: string }) {
  const c = useTheme();
  const cloud = usingCloud(useAI());
  if (!text && !busy) return null;
  return (
    <Card testID="ai-answer" style={{ borderColor: c.accent }}>
      {title ? <H level={3}>{title}</H> : null}
      {text ? <Markdown text={text} busy={busy} /> : <Text style={{ color: c.textSecondary, fontSize: 15.5 }}>Thinking…</Text>}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <Text style={{ color: c.textSecondary, fontSize: 12 }}>
          ✨ AI-generated {cloud ? 'by Google with your key' : 'on your phone'} · education, not medical advice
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
  // base64 is only used if the person chose a Google model; on-device Gemma reads the file directly.
  const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.7, allowsEditing: false, base64: true };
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

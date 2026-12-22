import * as Clipboard from 'expo-clipboard';
import { Markdown } from '@/components/markdown';
import { router } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { useEffect, useMemo, useState, type ReactNode } from 'react';

import { CopyTap } from '@/components/copy-tap';
import { Image, Pressable, Text, View } from 'react-native';

import { Button, Card, H, Muted } from '@/components/ui';
import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { closeVoiceMode } from '@/lib/voice-mode';
import { useT } from '@/i18n';
import { aiDownloaded, aiReady, clearSwitchNote, deviceRamGB, modelOnPhone, needRamGB, aiSupported, chooseDeviceModel, cloudProvider, deviceFits, downloadOnCellular, MODEL, startAI, stopAI, stopWaiting, useAI, waitForWifi } from '@/lib/ai';
import { polishAnswer } from '@/lib/ai-format';
import { PLACE_NAME } from '@/lib/care-costs';
import { loadProfileSnapshot } from '@/lib/ai-profile';
import { toolName, toolTagline } from '@/components/feature-ui';
import type { Feature } from '@/lib/features';
import { press } from '@/lib/haptics';
import { useLang } from '@/lib/i18n';

/**
 * Until an AI can answer, shows "Turn on your AI helper" (docs/ai-v2.md). The main choice is Gemma 4
 * on the phone: a one-time Wi-Fi download, private, free. The second choice, smaller, is the person's
 * own AI key (Google, Anthropic or Ollama, set up in AI settings). If Gemma was downloaded before, it
 * loads straight away.
 */
export function AIGate({ children }: { children: ReactNode }) {
  const c = useTheme();
  const t = useT();
  const ai = useAI();
  const supported = aiSupported();
  const onPhone = supported && modelOnPhone(MODEL.id);

  useEffect(() => {
    // If the model was downloaded before, load it straight away (no big download).
    // Not after a refusal (hold: no free memory): starting again at once would loop forever.
    if (supported && ai.status === 'off' && ai.hold === 'none') aiDownloaded().then((d) => {
      if (d) startAI();
    });
  }, [supported, ai.status, ai.hold]);

  // Ready, but the app had to change something (a smaller model on this phone): say so once, until dismissed.
  if (aiReady(ai))
    return (
      <>
        {ai.switchNote ? (
          <Pressable testID="ai-note" accessibilityRole="button" accessibilityHint={t('ai.noteDismiss')} onPress={clearSwitchNote} style={{ padding: 12, borderRadius: Radius.control, backgroundColor: c.backgroundSelected, gap: 4 }}>
            <Muted style={{ fontSize: 14 }}>
              {ai.switchNote === 'memory'
                ? ai.ramGB > 0
                  ? t('ai.tooBigForPhone', { ram: String(Math.round(ai.ramGB)), need: String(ai.needRamGB) })
                  : t('ai.switchBackMemory')
                : t('ai.switchBackFailed')}
            </Muted>
            <Text style={{ color: c.link, fontSize: 13, fontWeight: '700' }}>{t('ai.noteDismiss')}</Text>
          </Pressable>
        ) : null}
        {children}
      </>
    );
  const pct = Math.round(ai.progress * 100);
  const size = MODEL.sizeGB;
  return (
    <Card testID="ai-setup">
      <H level={3}>{ai.hold === 'memory' ? t('ai.setupMemoryTitle') : ai.status === 'downloading' || ai.status === 'loading' ? t('ai.setupGetting') : ai.status === 'error' ? t('ai.setupErrorTitle') : t('ai.setupTitle')}</H>
      {ai.status === 'downloading' || ai.status === 'loading' ? null : <Muted>{t('ai.setupBody')}</Muted>}
      <View style={{ gap: 6 }}>
        <Text style={{ color: c.text, fontSize: 17, fontWeight: '700' }}>{t('ai.usePrivate')}</Text>
        {supported ? (
          <>
            <Muted style={{ fontSize: 14 }}>{onPhone || ai.status === 'loading' ? t('ai.onPhoneSub') : t('ai.usePrivateSub', { size })}</Muted>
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
                <DownloadPrecautions />
                <Muted style={{ fontSize: 13 }}>{t('ai.dlPlugIn')}</Muted>
              </View>
            ) : ai.status === 'loading' ? (
              <Muted>{t('ai.privateLoading')}</Muted>
            ) : ai.hold !== 'none' || ai.waitingWifi ? (
              <DownloadPrecautions />
            ) : (
              <>
                {ai.status === 'error' ? <Muted style={{ color: c.danger }}>{ai.error}</Muted> : null}
                <Button testID="ai-download" title={ai.status === 'error' ? t('ai.tryAgain') : onPhone ? t('ai.startHelper') : t('ai.privateDownload', { size })} onPress={startAI} />
                {ai.status === 'error' && MODEL.id === 'e4b' ? (
                  <Button testID="ai-use-smaller-err" variant="ghost" title={t('ai.dlUseSmaller')} onPress={() => chooseDeviceModel('e2b').then(startAI)} />
                ) : null}
                <Muted style={{ fontSize: 13 }}>{t('ai.dlPlugIn')}</Muted>
              </>
            )}
          </>
        ) : (
          <Muted style={{ fontSize: 14 }}>{t('ai.privateUnsupported')}</Muted>
        )}
      </View>
      <View style={{ gap: 2 }}>
        <Pressable testID="ai-add-key" accessibilityRole="button" onPress={() => router.push('/tools/ai-settings')} hitSlop={8} style={{ minHeight: 44, justifyContent: 'center' }}>
          <Text style={{ color: c.link, fontWeight: '700', fontSize: 15 }}>{t('ai.useGoogleKey')}</Text>
        </Pressable>
        <Muted style={{ fontSize: 13 }}>{t('ai.useGoogleKeySub')}</Muted>
      </View>
    </Card>
  );
}

/**
 * Before the big Gemma download (lib/ai.ts startAI): on cellular, ask first, with "Wait for Wi-Fi"
 * as the main choice; offline or waiting, say so with a way to stop waiting; not enough space, say
 * how much is needed; and if the phone leaves Wi-Fi mid-download, say so. Shows nothing otherwise.
 */
export function DownloadPrecautions() {
  const c = useTheme();
  const t = useT();
  const ai = useAI();
  const size = MODEL.sizeGB;
  if (ai.status === 'downloading') return ai.offWifi ? <Muted style={{ fontSize: 14 }}>{t('ai.dlOffWifi')}</Muted> : null;
  if (ai.hold === 'memory') {
    // Too little RAM for this size (mostly older Android phones): offer the smaller size if it fits,
    // and the person's own AI key (Google, Anthropic or Ollama), which runs in that company's cloud instead of the phone.
    const known = ai.ramGB > 0 && ai.ramGB < ai.needRamGB;
    const smaller = MODEL.id === 'e4b' && deviceFits('e2b');
    return (
      <View style={{ gap: 6 }} accessibilityLiveRegion="polite" testID="ai-no-memory">
        <Muted style={{ fontSize: 14 }}>
          {/* The bigger size doesn't fit but the smaller one does: say exactly that, not "Gemma can't run here". */}
          {smaller
            ? t('ai.tooBigUseSmaller', { ram: String(Math.round(ai.ramGB || deviceRamGB() || 0)), need: String(needRamGB('e4b')) })
            : known
              ? t('ai.dlNoMemory', { ram: ai.ramGB, need: ai.needRamGB })
              : t('ai.dlNoMemoryUnknown')}
        </Muted>
        {smaller ? <Button testID="ai-use-smaller" title={t('ai.dlUseSmaller')} onPress={() => chooseDeviceModel('e2b').then(startAI)} /> : null}
        <Button testID="ai-open-settings" title={t('ai.dlOpenSettings')} variant="ghost" onPress={() => router.push('/tools/ai-settings')} />
      </View>
    );
  }
  if (ai.hold === 'space')
    return (
      <View style={{ gap: 6 }}>
        <Muted style={{ color: c.danger }}>{t('ai.dlNoSpace', { need: ai.needGB, free: ai.freeGB })}</Muted>
        <Button testID="ai-download-retry" title={t('ai.tryAgain')} variant="ghost" onPress={startAI} />
      </View>
    );
  if (ai.hold === 'cellular' && !ai.waitingWifi)
    return (
      <View style={{ gap: 6 }} testID="ai-cellular-choice">
        <Text style={{ color: c.text, fontSize: 16, fontWeight: '700' }} accessibilityRole="header">
          {t('ai.dlCellTitle')}
        </Text>
        <Muted style={{ fontSize: 14 }}>{t('ai.dlCellBody')}</Muted>
        <Button testID="ai-wait-wifi" title={t('ai.dlWaitWifi')} onPress={waitForWifi} />
        <Button testID="ai-use-cellular" title={t('ai.dlUseCell', { size })} variant="ghost" onPress={downloadOnCellular} />
      </View>
    );
  if (ai.waitingWifi)
    return (
      <View style={{ gap: 6 }} accessibilityLiveRegion="polite">
        {ai.hold === 'offline' ? <Text style={{ color: c.text, fontSize: 15, fontWeight: '600' }}>{t('ai.dlOffline')}</Text> : null}
        <Muted style={{ fontSize: 14 }}>{t('ai.dlWaiting')}</Muted>
        <Button testID="ai-stop-waiting" title={t('ai.dlStopWaiting')} variant="ghost" onPress={stopWaiting} />
      </View>
    );
  return null;
}

/**
 * An AI answer, clearly labeled, with a way to report a bad answer. When the answer is complete,
 * code adds the visuals the model forgot and the safety lines it left out (lib/ai-format.ts).
 * While it is being written: how many seconds so far, and a Stop button (stopAI, or the screen's own onStop).
 */
export function AIAnswer({ text, busy, title, emergency, onStop, stage, noStop }: { text: string; busy?: boolean; title?: string; emergency?: boolean; onStop?: () => void; /** The screen has its own Stop button. */ noStop?: boolean; stage?: string }) {
  const c = useTheme();
  const t = useT();
  const who = cloudProvider(useAI());
  // After a few seconds with nothing yet, say that's normal (cloud models can take a while to start).
  const [slow, setSlow] = useState(false);
  const waiting = !!busy && !text;
  // Seconds since it started, so a long wait shows it is still working.
  const [tick, setTick] = useState({ start: 0, now: 0 });
  useEffect(() => {
    if (!busy) return;
    const start = Date.now();
    const id = setInterval(() => setTick({ start, now: Date.now() }), 1000);
    return () => clearInterval(id);
  }, [busy]);
  const secs = tick.start ? Math.max(0, Math.round((tick.now - tick.start) / 1000)) : 0;
  useEffect(() => {
    if (!waiting) return;
    const id = setTimeout(() => setSlow(true), 6000);
    return () => {
      clearTimeout(id);
      setSlow(false);
    };
  }, [waiting]);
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
  const by = who === 'anthropic' ? t('ai.aiByAnthropic') : who === 'ollama' ? t('ai.aiByOllama') : who === 'google' ? t('ai.aiByGoogle') : t('ai.aiByPhone');
  return (
    <Card testID="ai-reply" style={{ borderColor: c.accent }}>
      {title ? <H level={3}>{title}</H> : null}
      {shown && !busy ? (
        <CopyTap text={shown} longOnly testID="ai-reply-copy">
          <Markdown text={shown} busy={busy} />
        </CopyTap>
      ) : shown ? <Markdown text={shown} busy={busy} /> : <Text style={{ color: c.textSecondary, fontSize: 15.5 }}>{stage || t('screens.aiThinking')}</Text>}
      {!shown && busy && slow ? <Text style={{ color: c.textSecondary, fontSize: 13.5 }}>{t(who ? 'ai.aiSlowCloud' : 'ai.aiSlowPhone')}</Text> : null}
      {busy ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <Text accessibilityLiveRegion="none" style={{ color: c.textSecondary, fontSize: 13 }}>
            {t('ai.elapsed', { s: secs })}
          </Text>
          {noStop ? null : <Pressable
            testID="ai-stop"
            accessibilityRole="button"
            accessibilityHint={t('ai.stopHint')}
            onPress={() => {
              press();
              (onStop ?? stopAI)();
            }}
            hitSlop={8}
            style={{ minHeight: 44, paddingHorizontal: 18, borderRadius: Radius.pill, justifyContent: 'center', borderWidth: 1, borderColor: c.danger }}>
            <Text style={{ color: c.danger, fontSize: 15, fontWeight: '700' }}>■ {t('ai.stop')}</Text>
          </Pressable>}
        </View>
      ) : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <Text style={{ color: c.textSecondary, fontSize: 12 }}>
          ✨ {by} · {t('ai.aiNotAdvice')}
        </Text>
        {!busy && shown ? <CopyLink text={shown} /> : null}
        {!busy ? (
          <Pressable
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => {
              closeVoiceMode();
              router.push({ pathname: '/more/report', params: { where: t('screens.aiWhereAnswer'), what: text.slice(0, 600) } });
            }}>
            <Text style={{ color: c.link, fontSize: 13, fontWeight: '700' }}>{t('screens.aiReport')}</Text>
          </Pressable>
        ) : null}
      </View>
    </Card>
  );
}

/** A small "Copy" word under an answer (the answer itself copies with a long press). */
function CopyLink({ text }: { text: string }) {
  const c = useTheme();
  const t = useT();
  const [done, setDone] = useState(false);
  return (
    <Pressable
      testID="ai-copy"
      accessibilityRole="button"
      hitSlop={8}
      onPress={async () => {
        await Clipboard.setStringAsync(text).catch(() => {});
        setDone(true);
        setTimeout(() => setDone(false), 2000);
      }}>
      <Text style={{ color: c.link, fontSize: 13, fontWeight: '700' }}>{done ? t('care.copied') : t('care.copy')}</Text>
    </Pressable>
  );
}

/** Take a photo or pick one from the library. Returns a file URI or null. */
export type Photo = { uri: string; base64?: string };
export async function pickPhoto(from: 'camera' | 'library'): Promise<Photo | null> {
  if (from === 'camera') {
    const p = await ImagePicker.requestCameraPermissionsAsync();
    if (!p.granted) return null;
  }
  // base64 is only used with the person's own Google, Anthropic or Ollama key; Gemma on the phone reads the file directly.
  // quality 0.5 keeps a typical photo small; exif stays off (the default), so no location is sent.
  const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.5, allowsEditing: false, base64: true, exif: false };
  const r = from === 'camera' ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
  const a = r.canceled ? null : r.assets[0];
  return a ? { uri: a.uri, base64: a.base64 ?? undefined } : null;
}

export function PhotoButtons({ onPhoto, label }: { onPhoto: (p: Photo) => void; label?: string }) {
  const t = useT();
  const go = async (from: 'camera' | 'library') => {
    const p = await pickPhoto(from);
    if (p) onPhoto(p);
  };
  return (
    <View style={{ flexDirection: 'row', gap: 8 }}>
      <Button title={label ?? t('screens.aiTakePhoto')} onPress={() => go('camera')} style={{ flex: 1 }} />
      <Button title={t('screens.aiChoosePhoto')} variant="ghost" onPress={() => go('library')} style={{ flex: 1 }} />
    </View>
  );
}

export function PhotoPreview({ uri }: { uri: string }) {
  return <Image source={{ uri }} style={{ width: '100%', height: 220, borderRadius: Radius.md }} resizeMode="cover" accessibilityIgnoresInvertColors />;
}

/**
 * "Open <feature>" chips under an AI answer (from askAI's `actions`). Each one navigates to the feature.
 * Shared by the Ask tab and hub agents.
 */
/** onOpen: told which one was tapped (the chat keeps it with the answer, answer-feedback.ts). */
export function FeatureChips({ features, onOpen }: { features: Feature[]; onOpen?: (f: Feature) => void }) {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  if (!features.length) return null;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }} accessibilityRole="list" accessibilityLabel={t('ai.suggestedFeatures')}>
      {features.map((f) => {
        const name = toolName(f, lang);
        return (
          <Pressable
            key={f.id}
            testID={`action-${f.id}`}
            accessibilityRole="button"
            accessibilityLabel={t('ai.openFeature', { name })}
            accessibilityHint={toolTagline(f, lang)}
            hitSlop={4}
            onPress={() => {
              press();
              onOpen?.(f);
              closeVoiceMode(); // the chat over a page closes, so the screen that opens is what you see
              router.push(f.route as never);
            }}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              minHeight: 44,
              paddingHorizontal: 14,
              paddingVertical: 8,
              borderRadius: Radius.pill,
              borderWidth: 1,
              borderColor: c.primary,
              backgroundColor: c.glassFill,
              opacity: pressed ? 0.7 : 1,
            })}>
            <Text style={{ fontSize: 16 }}>{f.icon}</Text>
            <Text style={{ color: c.primary, fontSize: 15, fontWeight: '700', flexShrink: 1 }}>{t('ai.openFeature', { name })}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/**
 * Sample questions for the empty chat, about the three promises, for people with little or no insurance.
 * Personalized: a saved medicine or condition becomes the first question.
 */
export function useStarters(): string[] {
  const t = useT();
  const [first, setFirst] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    loadProfileSnapshot()
      .then((s) => {
        if (!live) return;
        const med = s.meds?.[0]?.split(/\s+\d/)[0]?.trim();
        const cond = s.conditions?.[0];
        if (med) setFirst(t('ai.starterMyMed', { med }));
        else if (cond) setFirst(t('ai.starterMyCondition', { condition: cond }));
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [t]);
  const base = [t('ai.starterUninsured'), t('ai.starterOzempic'), t('ai.starterCholesterol'), t('ai.starterLabs'), t('ai.starterTelehealth')];
  return first ? [first, ...base.filter((x) => x !== first)].slice(0, 5) : base;
}

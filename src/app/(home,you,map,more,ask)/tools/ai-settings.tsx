import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { AccessibilityInfo, Alert, Linking, Pressable, Switch, Text, TextInput, View } from 'react-native';

import { DownloadPrecautions } from '@/components/ai-ui';
import { Button, Card, Chip, H, Muted, Screen } from '@/components/ui';
import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { aiDownloaded, aiSupported, deviceRamGB, chooseDeviceModel, clearSwitchNote, deviceFits, modelOnPhone, needRamGB, removeModel, startAI, chooseEngine, DEVICE_MODELS, loadEngine, MODEL, removeAI, useAI, type DeviceModel } from '@/lib/ai';
import { engineKind } from '@/lib/ai-engine';
import { ANTHROPIC_KEY_URL, clearAnthropicKey, getAnthropicKey, listAnthropicModels, setAnthropicKey } from '@/lib/anthropic-ai';
import { clearKey, getKey, KEY_URL, listModels, setKey } from '@/lib/cloud-ai';
import { checkOllamaKey, clearOllamaKey, getOllamaKey, listOllamaModels, OLLAMA_KEY_URL, setOllamaKey } from '@/lib/ollama-ai';
import type { OllamaProblem } from '@/lib/ai-engine';
import { clearModelList, dismissModelNotice, getModelList, saveModelList, useModelNotice, type ModelList } from '@/lib/model-cache';
import { curateModels, type Tier } from '@/lib/model-pick';
import { CLOUD_KINDS, resetCloudConsent, saveCloudConsent, useCloudConsent, type CloudConsent, type CloudKind, type CloudProvider } from '@/lib/consent';
import { setSensitiveToCloud, useSensitiveToCloud } from '@/lib/sensitive-cloud';
import { useT, type MessageKey } from '@/i18n';

const KIND_TEXT: Record<CloudKind, [MessageKey, MessageKey]> = {
  list: ['profile.cloudList', 'profile.cloudListSub'],
  health: ['profile.cloudHealth', 'profile.cloudHealthSub'],
  location: ['profile.cloudLocation', 'profile.cloudLocationSub'],
  notes: ['profile.cloudNotes', 'profile.cloudNotesSub'],
  background: ['profile.cloudBackground', 'profile.cloudBackgroundSub'],
};

/** Consent words for each own-key provider. Google keeps its original keys; Anthropic has its own. */
const CONSENT_TEXT: Record<CloudProvider, { title: MessageKey; always: MessageKey; agree: MessageKey; stop: MessageKey; extra?: MessageKey }> = {
  google: { title: 'profile.cloudTitle', always: 'profile.cloudAlways', agree: 'profile.cloudAgree', stop: 'profile.cloudStop', extra: 'profile.cloudFree' },
  anthropic: { title: 'ai.anthropicConsentTitle', always: 'ai.anthropicAlways', agree: 'ai.anthropicAgree', stop: 'ai.anthropicStop' },
  ollama: { title: 'ai.ollamaConsentTitle', always: 'ai.ollamaAlways', agree: 'ai.ollamaAgree', stop: 'ai.ollamaStop' },
};

/** Plain words for why an Ollama key check didn't go through (ollama-ai.ts checkOllamaKey). */
const OLLAMA_PROBLEM_TEXT: Record<OllamaProblem, MessageKey> = {
  key: 'ai.ollamaErrKey',
  plan: 'ai.ollamaErrPlan',
  limit: 'ai.ollamaErrLimit',
  busy: 'ai.ollamaErrBusy',
  model: 'ai.ollamaErrModel',
  other: 'ai.ollamaErrBusy',
};

/**
 * One tap to the provider's own key page (opens in the phone's browser, where the person is likely
 * signed in), and three short steps. Used in all three own-key cards.
 */
function GetKeyLink({ title, url, testID }: { title: string; url: string; testID: string }) {
  const t = useT();
  return (
    <View style={{ gap: 4 }}>
      <Button testID={testID} title={title} variant="ghost" onPress={() => Linking.openURL(url).catch(() => {})} />
      <Muted style={{ fontSize: 13.5 }}>{t('ai.keySteps')}</Muted>
    </View>
  );
}

/**
 * Explicit, per-type consent before anything goes to Google, Anthropic or Ollama with the person's own key
 * (App Review 5.1.2(i)). Gemma on the phone needs none. Each kind of personal data is off until
 * the person turns it on.
 */
function CloudConsentCard({ provider, onStop }: { provider: CloudProvider; onStop: () => void }) {
  const c = useTheme();
  const t = useT();
  const words = CONSENT_TEXT[provider];
  const saved = useCloudConsent(provider);
  // Before agreeing, choices are a draft. After, each switch saves at once.
  const [pending, setDraft] = useState<CloudConsent>(saved);
  const draft = saved.agreed ? saved : pending;
  const toggle = (k: CloudKind, v: boolean) => {
    const next = { ...draft, [k]: v };
    if (saved.agreed) saveCloudConsent(next, provider);
    else setDraft(next);
  };
  return (
    <Card>
      <H level={3}>{t(words.title)}</H>
      <Text style={{ color: c.text, fontSize: 15, lineHeight: 21 }}>{t(words.always)}</Text>
      <Muted>{t('profile.cloudPick')}</Muted>
      {CLOUD_KINDS.map((k) => (
        <View key={k} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 }}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ color: c.text, fontSize: 16, fontWeight: '600' }}>{t(KIND_TEXT[k][0])}</Text>
            <Muted style={{ fontSize: 13.5 }}>{t(KIND_TEXT[k][1])}</Muted>
          </View>
          <Switch
            testID={`${provider}-cloud-${k}`}
            accessibilityLabel={`${t(KIND_TEXT[k][0])}. ${t(KIND_TEXT[k][1])}`}
            value={draft[k]}
            onValueChange={(v) => toggle(k, v)}
          />
        </View>
      ))}
      {words.extra ? <Muted style={{ fontSize: 13 }}>{t(words.extra)}</Muted> : null}
      {saved.agreed ? (
        <>
          <Muted style={{ fontSize: 13 }}>{t('profile.cloudAgreed', { date: new Date(saved.at).toLocaleDateString() })}</Muted>
          <Button testID={`${provider}-cloud-stop`} title={t(words.stop)} variant="ghost" onPress={onStop} />
        </>
      ) : (
        <Button testID={`${provider}-cloud-agree`} title={t(words.agree)} onPress={() => saveCloudConsent({ ...draft, agreed: true, at: Date.now() }, provider)} />
      )}
    </Card>
  );
}

/**
 * "Let my own cloud AI see sensitive results" (sensitive-cloud.ts). Off by default. Turning it on needs
 * the person's tap and a yes on a plain confirm sheet; turning it off is one tap and takes effect at once.
 * Only for their own cloud key: sensitive results still never show in alerts or on Home and never go to Super Health.
 */
function SensitiveCloudCard() {
  const c = useTheme();
  const t = useT();
  const on = useSensitiveToCloud();
  const [note, setNote] = useState<MessageKey | null>(null);
  const done = (k: MessageKey) => {
    setNote(k);
    AccessibilityInfo.announceForAccessibility(t(k));
  };
  const change = (v: boolean) => {
    if (!v) {
      setSensitiveToCloud(false, 'person-tap').catch(() => {});
      return done('ai.sensTurnedOff');
    }
    Alert.alert(t('ai.sensConfirmTitle'), t('ai.sensConfirmBody'), [
      { text: t('ai.sensConfirmNo'), style: 'cancel' },
      {
        text: t('ai.sensConfirmYes'),
        onPress: () => {
          setSensitiveToCloud(true, 'person-tap').catch(() => {});
          done('ai.sensTurnedOn');
        },
      },
    ]);
  };
  return (
    <Card>
      <H level={3}>{t('ai.sensTitle')}</H>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ color: c.text, fontSize: 16, fontWeight: '600' }}>{t('ai.sensSwitch')}</Text>
          <Muted style={{ fontSize: 13.5 }}>{t(on ? 'ai.sensSubOn' : 'ai.sensSub')}</Muted>
        </View>
        <Switch
          testID="ai-sensitive-cloud"
          accessibilityLabel={`${t('ai.sensSwitch')}. ${t(on ? 'ai.sensSubOn' : 'ai.sensSub')}`}
          value={on}
          onValueChange={change}
        />
      </View>
      <Muted style={{ fontSize: 13 }}>{t('ai.sensNever')}</Muted>
      {note ? (
        <View accessibilityLiveRegion="polite">
          <Muted testID="ai-sensitive-cloud-note" style={{ fontSize: 13.5, color: c.text }}>{t(note)}</Muted>
        </View>
      ) : null}
    </Card>
  );
}

const TIER_TEXT: Record<Tier, MessageKey> = {
  best: 'ai.tierBest',
  balanced: 'ai.tierBalanced',
  fast: 'ai.tierFast',
  gemma: 'ai.tierGemma',
  other: 'ai.tierOther',
};

/** In plain words: what each kind of model is good for in Super Health. */
const TIER_WHY: Record<Tier, MessageKey> = {
  best: 'ai.whyBest',
  balanced: 'ai.whyBalanced',
  fast: 'ai.whyFast',
  gemma: 'ai.whyGemma',
  other: 'ai.whyOther',
};

/**
 * A few smart picks from the key's own model list (model-pick.ts), the one best for Super Health first,
 * each with what it is good for, so nobody has to know model names. "Show all models" opens the whole
 * filtered list for power users. No model id is written in the app.
 */
function ModelPicker({ provider, list, engine }: { provider: CloudProvider; list: ModelList; engine: string }) {
  const c = useTheme();
  const t = useT();
  const notice = useModelNotice();
  const { choices, all, recommended } = list.curated;
  const inChoices = choices.some((m) => m.id === engine);
  // Open the full list by itself when the model in use is only there.
  const [showAll, setShowAll] = useState(!inChoices && all.some((m) => m.id === engine));
  // The recommended one first, then the fastest, then the slowest.
  const ORDER: Tier[] = ['balanced', 'fast', 'best', 'gemma', 'other'];
  const picks = [...choices].sort((a, b) => (a.id === recommended ? -1 : b.id === recommended ? 1 : ORDER.indexOf(a.tier) - ORDER.indexOf(b.tier)));
  const shown = showAll || !choices.length ? all : picks;
  const current = [...choices, ...all].find((m) => m.id === engine);
  const pick = async (id: string) => {
    if (notice?.provider === provider) await dismissModelNotice();
    await chooseEngine(id);
  };
  return (
    <>
      {notice?.provider === provider ? (
        <Text accessibilityLiveRegion="polite" style={{ color: c.text, fontSize: 14.5, fontWeight: '600' }}>
          {t('ai.modelSwitched', { from: notice.from, to: notice.to })}
        </Text>
      ) : null}
      {list.offline ? <Muted style={{ fontSize: 13 }}>{t('ai.modelOffline', { date: new Date(list.at).toLocaleDateString() })}</Muted> : null}
      {/* A slow model is chosen for chat: say so, with a one-tap way back to the recommended one. */}
      {current && current.tier === 'best' && recommended && recommended !== engine ? (
        <View testID="model-slow" style={{ gap: 6, padding: 12, borderRadius: Radius.control, backgroundColor: c.backgroundSelected }}>
          <Text style={{ color: c.text, fontSize: 14.5 }}>{t('ai.slowPick')}</Text>
          <Button testID="model-use-recommended" title={t('ai.useRecommended')} onPress={() => pick(recommended)} />
        </View>
      ) : null}
      <View style={{ gap: 8 }}>
        {shown.map((m) => {
          const on = engine === m.id;
          const rec = m.id === recommended;
          return (
            <Pressable
              key={m.id}
              testID={`model-${m.tier}`}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              onPress={() => pick(m.id)}
              style={{ padding: 12, borderRadius: Radius.control, borderWidth: on ? 2 : 1, borderColor: on ? c.primary : c.glassStroke, backgroundColor: on ? c.primarySoft : c.glassFill, gap: 3 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <Text style={{ color: c.text, fontSize: 16, fontWeight: '700' }}>
                  {on ? '● ' : '○ '}
                  {m.name}
                </Text>
                {rec ? (
                  <Text style={{ color: c.onPrimary, backgroundColor: c.primary, fontSize: 12, fontWeight: '700', paddingHorizontal: 8, paddingVertical: 2, borderRadius: Radius.pill, overflow: 'hidden' }}>
                    {t('ai.bestForApp')}
                  </Text>
                ) : null}
              </View>
              <Text style={{ color: c.textSecondary, fontSize: 14 }}>
                {t(TIER_TEXT[m.tier])} · {t(rec ? 'ai.whyBalanced' : TIER_WHY[m.tier])}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {all.length > choices.length && choices.length ? (
        <Button
          title={t(showAll ? 'ai.modelShowFewer' : 'ai.modelShowAll')}
          variant="ghost"
          onPress={() => setShowAll((v) => !v)}
        />
      ) : null}
    </>
  );
}

/**
 * Choose where AI answers come from, in this order (docs/ai-v2.md): 1) Gemma 4 on the phone (default,
 * private, free), 2) the person's own Google key for bigger Gemma models, 3) under "Other options",
 * the person's own Anthropic key or Ollama key (open models in Ollama's cloud).
 */
export default function AISettings() {
  const c = useTheme();
  const t = useT();
  const ai = useAI();
  const consent = useCloudConsent('google');
  const aConsent = useCloudConsent('anthropic');
  const oConsent = useCloudConsent('ollama');
  const privateToCloud = useSensitiveToCloud();
  const [oKey, setOKeyText] = useState('');
  const [oSaved, setOSaved] = useState(false);
  const [oModels, setOModels] = useState<ModelList | null>(null);
  const [oMsg, setOMsg] = useState('');
  const [oBusy, setOBusy] = useState(false);
  const [aKey, setAKeyText] = useState('');
  const [aSaved, setASaved] = useState(false);
  const [aModels, setAModels] = useState<ModelList | null>(null);
  const [aMsg, setAMsg] = useState('');
  const [aBusy, setABusy] = useState(false);
  const [key, setKeyText] = useState('');
  const [saved, setSaved] = useState(false);
  const [models, setModels] = useState<ModelList | null>(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [downloaded, setDownloaded] = useState(false);

  const refresh = async (k?: string | null) => {
    const kk = k ?? (await getKey());
    setSaved(!!kk);
    if (!kk) return setModels(null);
    try {
      // The saved list (refreshed when it is a week old), or a new one from Google.
      setModels(await getModelList('google'));
      setMsg('');
    } catch (e: any) {
      setMsg(e.message);
    }
  };

  const refreshAnthropic = async (k?: string | null) => {
    const kk = k ?? (await getAnthropicKey());
    setASaved(!!kk);
    if (!kk) return setAModels(null);
    try {
      setAModels(await getModelList('anthropic'));
      setAMsg('');
    } catch (e: any) {
      setAMsg(e.message);
    }
  };

  const refreshOllama = async (k?: string | null) => {
    const kk = k ?? (await getOllamaKey());
    setOSaved(!!kk);
    if (!kk) return setOModels(null);
    try {
      setOModels(await getModelList('ollama'));
      setOMsg('');
    } catch (e: any) {
      setOMsg(e.message);
    }
  };

  useEffect(() => {
    getKey().then(refresh);
    getAnthropicKey().then(refreshAnthropic);
    getOllamaKey().then(refreshOllama);
  }, []);
  useEffect(() => {
    aiDownloaded().then(setDownloaded);
  }, [ai.deviceModel]);

  const pickDevice = async (id: DeviceModel['id']) => {
    await chooseEngine('device');
    await chooseDeviceModel(id);
    setDownloaded(await aiDownloaded());
  };

  const save = async () => {
    const k = key.trim();
    if (!k) return;
    setBusy(true);
    try {
      const list = await listModels(k); // checks the key works before saving it
      await setKey(k);
      setKeyText('');
      setSaved(true);
      setModels(await saveModelList('google', list));
      setMsg('');
      await loadEngine();
    } catch (e: any) {
      setMsg(e.message);
    } finally {
      setBusy(false);
    }
  };

  const forget = () =>
    Alert.alert('Remove your Google key?', 'Super Health will go back to the AI on your phone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          await clearKey();
          await clearModelList('google');
          await resetCloudConsent('google');
          await loadEngine();
          setSaved(false);
          setModels(null);
        },
      },
    ]);

  /** Take back consent: answers come from the phone again. */
  const stopCloud = async (p: CloudProvider) => {
    await resetCloudConsent(p);
    if (engineKind(ai.engine) === p) await chooseEngine('device');
    else await loadEngine();
  };

  const saveAnthropic = async () => {
    const k = aKey.trim();
    if (!k) return;
    setABusy(true);
    try {
      const list = await listAnthropicModels(k); // checks the key works before saving it
      await setAnthropicKey(k);
      setAKeyText('');
      setASaved(true);
      setAModels(await saveModelList('anthropic', list));
      setAMsg('');
      await loadEngine();
    } catch (e: any) {
      setAMsg(e.message);
    } finally {
      setABusy(false);
    }
  };

  const forgetAnthropic = () =>
    Alert.alert(t('ai.anthropicRemove'), 'Super Health will go back to Gemma on your phone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          await clearAnthropicKey();
          await clearModelList('anthropic');
          await resetCloudConsent('anthropic');
          if (engineKind(ai.engine) === 'anthropic') await chooseEngine('device');
          else await loadEngine();
          setASaved(false);
          setAModels(null);
        },
      },
    ]);

  const saveOllama = async () => {
    const k = oKey.trim();
    if (!k) return;
    setOBusy(true);
    setOMsg('');
    try {
      const list = await listOllamaModels(k);
      // A one-word test call on the model that would be used: a wrong key stops here and isn't saved.
      const problem = await checkOllamaKey(k, curateModels('ollama', list).recommended);
      await setOllamaKey(k);
      setOKeyText('');
      setOSaved(true);
      setOModels(await saveModelList('ollama', list));
      setOMsg(problem ? t(OLLAMA_PROBLEM_TEXT[problem]) : '');
      await loadEngine();
    } catch (e: any) {
      setOMsg(e?.problem ? t(OLLAMA_PROBLEM_TEXT[e.problem as OllamaProblem]) : e.message);
    } finally {
      setOBusy(false);
    }
  };

  const forgetOllama = () =>
    Alert.alert(t('ai.ollamaRemove'), t('ai.backToPhone'), [
      { text: t('ai.cancel'), style: 'cancel' },
      {
        text: t('ai.remove'),
        style: 'destructive',
        onPress: async () => {
          await clearOllamaKey();
          await clearModelList('ollama');
          await resetCloudConsent('ollama');
          if (engineKind(ai.engine) === 'ollama') await chooseEngine('device');
          else await loadEngine();
          setOSaved(false);
          setOModels(null);
          setOMsg('');
        },
      },
    ]);

  return (
    <Screen noTopInset>
      <H level={3}>Where answers come from</H>
      <Card>
        <H level={3}>Gemma 4 on your phone (recommended)</H>
        <Muted style={{ fontSize: 13.5 }}>The AI runs only on this phone. Nothing leaves it, and it’s free. Pick a size:</Muted>
        {DEVICE_MODELS.map((m) => (
          <View key={m.id} style={{ gap: 2 }}>
            <Chip
              label={t(m.id === 'e4b' ? 'ai.modelE4b' : 'ai.modelE2b')}
              selected={ai.engine === 'device' && ai.deviceModel === m.id}
              onPress={() => pickDevice(m.id)}
            />
            <Muted style={{ fontSize: 12.5, marginLeft: 4 }}>{t(m.id === 'e4b' ? 'ai.e4bBlurb' : 'ai.e2bBlurb')}</Muted>
            {aiSupported() && !deviceFits(m.id) ? (
              <Muted style={{ fontSize: 12.5, marginLeft: 4, color: c.danger }}>{t('ai.notThisPhone', { need: String(needRamGB(m.id)) })}</Muted>
            ) : null}
            {aiSupported() && !deviceFits(m.id) && m.id !== MODEL.id && modelOnPhone(m.id) ? (
              <Button
                testID={`ai-remove-${m.id}`}
                variant="ghost"
                title={t('ai.removeUnused', { size: String(m.sizeGB) })}
                onPress={() => removeModel(m.id).then(() => setDownloaded(false))}
              />
            ) : null}
          </View>
        ))}
        {ai.engine === 'device' && ai.status === 'ready' ? (
          <Muted testID="ai-window" style={{ fontSize: 12.5 }}>
            {t('ai.phoneWindow', { k: String(Math.round(ai.phoneWindow / 1024)), ram: String(deviceRamGB() ?? '?') })}
          </Muted>
        ) : null}
        {ai.switching ? (
          <View style={{ gap: 6 }} testID="ai-switching" accessibilityLiveRegion="polite">
            <View
              accessible
              accessibilityRole="progressbar"
              accessibilityValue={{ min: 0, max: 100, now: Math.round(ai.switching.progress * 100) }}
              style={{ height: 10, borderRadius: 99, backgroundColor: c.backgroundElement, overflow: 'hidden' }}>
              <View style={{ width: `${Math.round(ai.switching.progress * 100)}%`, height: '100%', backgroundColor: c.primary }} />
            </View>
            <Muted style={{ fontSize: 13.5 }}>{t('ai.switching', { pct: Math.round(ai.switching.progress * 100) })}</Muted>
          </View>
        ) : null}
        {ai.switchNote ? (
          <Pressable onPress={clearSwitchNote} accessibilityRole="button" testID="ai-switch-note">
            <Muted style={{ fontSize: 13.5, color: c.danger }}>{ai.switchNote === 'memory'
                ? ai.ramGB > 0
                  ? t('ai.tooBigForPhone', { ram: String(Math.round(ai.ramGB)), need: String(ai.needRamGB) })
                  : t('ai.switchBackMemory')
                : t('ai.switchBackFailed')}</Muted>
          </Pressable>
        ) : null}
        <Muted style={{ fontSize: 13.5 }}>
          {aiSupported()
            ? downloaded
              ? 'Downloaded on this phone.'
              : `Needs a one-time ${MODEL.sizeGB} GB download.`
            : 'The on-phone AI needs the full app on an iPhone.'}
        </Muted>
        {aiSupported() && !downloaded && !ai.switching ? (
          ai.status === 'downloading' || ai.status === 'loading' || ai.hold !== 'none' || ai.waitingWifi ? (
            <DownloadPrecautions />
          ) : (
            <Button testID="ai-settings-download" title={t('ai.privateDownload', { size: MODEL.sizeGB })} onPress={startAI} />
          )
        ) : null}
        {ai.status === 'downloading' && !downloaded ? <Muted style={{ fontSize: 13.5 }}>{t('ai.privateDownloading', { pct: Math.round(ai.progress * 100) })}</Muted> : null}
        {downloaded ? (
          <Button
            title={`Remove the AI from this phone (frees ${MODEL.sizeGB} GB)`}
            variant="ghost"
            onPress={async () => {
              await removeAI();
              setDownloaded(false);
            }}
          />
        ) : null}
      </Card>

      <Button testID="open-chat" title="Chat with the AI helper" onPress={() => router.push('/tools/chat')} />
      <Button testID="open-persona" title="AI personality" variant="ghost" onPress={() => router.push('/tools/persona' as never)} />
      <Button testID="open-premium-search" title={t('care.premium')} variant="ghost" onPress={() => router.push('/you/premium-search' as never)} />

      <Card>
        <H level={3}>Use your own Google AI key (optional)</H>
        <Muted>
          With a free or paid key from Google AI Studio you can use bigger Gemma models and Google’s Gemini models. They are smarter and
          read long documents better, but they run in Google’s cloud.
        </Muted>
        <View style={{ borderLeftWidth: 4, borderLeftColor: c.modest, backgroundColor: c.modestBg, padding: 10, borderRadius: Radius.sm, gap: 4 }}>
          <Text style={{ color: c.text, fontWeight: '700' }}>Before you turn this on</Text>
          <Text style={{ color: c.text, fontSize: 14, lineHeight: 20 }}>
            • What you type, say and photograph for the AI is sent to Google to answer it. Your health details are sent only if
            you allow them, one kind at a time.{'\n'}• Google may charge your key; check
            your usage at aistudio.google.com.{'\n'}• Free keys may let Google use what you send to improve their products. Don’t use a free
            key for anything you want to keep private.{'\n'}• Your key is stored in the iPhone Keychain and only sent to Google.
          </Text>
        </View>
        {saved ? (
          <>
            <Text style={{ color: c.strong, fontWeight: '700' }}>Key saved ✓</Text>
            <Button title="Remove my key" variant="ghost" onPress={forget} />
          </>
        ) : (
          <>
            <GetKeyLink testID="google-get-key" title={t('ai.googleGetKey')} url={KEY_URL} />
            <TextInput
              testID="ai-key"
              value={key}
              onChangeText={setKeyText}
              placeholder="Paste your key here"
              placeholderTextColor={c.textSecondary}
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry
              style={{ borderWidth: 1, borderColor: c.line, borderRadius: Radius.md, paddingHorizontal: 14, paddingVertical: 11, color: c.text, backgroundColor: c.surface, fontSize: 15 }}
            />
            <Button title={busy ? 'Checking…' : 'Save key'} onPress={save} />
          </>
        )}
        {msg ? <Muted style={{ color: c.danger }}>{msg}</Muted> : null}
      </Card>

      {saved ? <CloudConsentCard provider="google" key={consent.agreed ? 'g-agreed' : 'g-asking'} onStop={() => stopCloud('google')} /> : null}

      {models?.curated.all.length && !consent.agreed ? <Muted>{t('profile.cloudNeedAgree')}</Muted> : null}
      {models?.curated.all.length && consent.agreed ? (
        <Card>
          <H level={3}>Pick a Google model</H>
          <ModelPicker provider="google" list={models} engine={ai.engine} />
          <Muted style={{ fontSize: 12.5 }}>This list comes from Google and shows the models your key can use.</Muted>
        </Card>
      ) : null}

      <H level={3}>{t('ai.otherOptions')}</H>
      <Card>
        <H level={3}>{t('ai.anthropicTitle')}</H>
        <Muted>{t('ai.anthropicNote')}</Muted>
        {aSaved ? (
          <>
            <Text style={{ color: c.strong, fontWeight: '700' }}>{t('ai.keySaved')}</Text>
            <Button title={t('ai.anthropicRemove')} variant="ghost" onPress={forgetAnthropic} />
          </>
        ) : (
          <>
            <GetKeyLink testID="anthropic-get-key" title={t('ai.anthropicGetKey')} url={ANTHROPIC_KEY_URL} />
            <TextInput
              testID="anthropic-key"
              accessibilityLabel={t('ai.anthropicPaste')}
              value={aKey}
              onChangeText={setAKeyText}
              placeholder={t('ai.anthropicPaste')}
              placeholderTextColor={c.textSecondary}
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry
              style={{ borderWidth: 1, borderColor: c.line, borderRadius: Radius.md, paddingHorizontal: 14, paddingVertical: 11, color: c.text, backgroundColor: c.surface, fontSize: 15 }}
            />
            <Button title={aBusy ? t('ai.checking') : t('ai.saveKey')} onPress={saveAnthropic} />
          </>
        )}
        {aMsg ? <Muted style={{ color: c.danger }}>{aMsg}</Muted> : null}
      </Card>
      {aSaved ? <CloudConsentCard provider="anthropic" key={aConsent.agreed ? 'a-agreed' : 'a-asking'} onStop={() => stopCloud('anthropic')} /> : null}
      {aSaved && !aConsent.agreed ? <Muted>{t('ai.anthropicNeedAgree')}</Muted> : null}
      {aSaved && aConsent.agreed && aModels?.curated.all.length ? (
        <Card>
          <H level={3}>{t('ai.anthropicPick')}</H>
          <ModelPicker provider="anthropic" list={aModels} engine={ai.engine} />
        </Card>
      ) : null}

      <Card>
        <H level={3}>{t('ai.ollamaTitle')}</H>
        <Muted>{t('ai.ollamaNote')}</Muted>
        {oSaved ? (
          <>
            <Text style={{ color: c.strong, fontWeight: '700' }}>{t('ai.keySaved')}</Text>
            <Button testID="ollama-remove" title={t('ai.ollamaRemove')} variant="ghost" onPress={forgetOllama} />
          </>
        ) : (
          <>
            <GetKeyLink testID="ollama-get-key" title={t('ai.ollamaGetKey')} url={OLLAMA_KEY_URL} />
            <TextInput
              testID="ollama-key"
              accessibilityLabel={t('ai.ollamaPaste')}
              value={oKey}
              onChangeText={setOKeyText}
              placeholder={t('ai.ollamaPaste')}
              placeholderTextColor={c.textSecondary}
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry
              style={{ borderWidth: 1, borderColor: c.line, borderRadius: Radius.md, paddingHorizontal: 14, paddingVertical: 11, color: c.text, backgroundColor: c.surface, fontSize: 15 }}
            />
            <Button testID="ollama-save" title={oBusy ? t('ai.checking') : t('ai.saveKey')} onPress={saveOllama} />
          </>
        )}
        {oMsg ? (
          <View accessibilityLiveRegion="polite">
            <Muted style={{ color: c.danger }}>{oMsg}</Muted>
          </View>
        ) : null}
      </Card>
      {oSaved ? <CloudConsentCard provider="ollama" key={oConsent.agreed ? 'o-agreed' : 'o-asking'} onStop={() => stopCloud('ollama')} /> : null}
      {oSaved && !oConsent.agreed ? <Muted>{t('ai.ollamaNeedAgree')}</Muted> : null}
      {oSaved && oConsent.agreed && oModels?.curated.all.length ? (
        <Card>
          <H level={3}>{t('ai.ollamaPick')}</H>
          <ModelPicker provider="ollama" list={oModels} engine={ai.engine} />
          <Muted style={{ fontSize: 12.5 }}>{t('ai.ollamaListNote')}</Muted>
        </Card>
      ) : null}

      {saved || aSaved || oSaved || privateToCloud ? <SensitiveCloudCard /> : null}
    </Screen>
  );
}

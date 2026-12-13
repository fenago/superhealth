import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, Switch, Text, TextInput, View } from 'react-native';

import { SuperHealthAICard } from '@/components/ai-cloud-card';
import { openLink } from '@/components/rich-text';
import { Button, Card, Chip, H, Muted, Screen } from '@/components/ui';
import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { aiDownloaded, aiSupported, chooseDeviceModel, chooseEngine, DEVICE_MODELS, loadEngine, MODEL, removeAI, useAI, type DeviceModel } from '@/lib/ai';
import { clearKey, getKey, KEY_URL, listModels, setKey, type CloudModel } from '@/lib/cloud-ai';
import { CLOUD_KINDS, resetCloudConsent, saveCloudConsent, useCloudConsent, type CloudConsent, type CloudKind } from '@/lib/consent';
import { useT, type MessageKey } from '@/i18n';

const KIND_TEXT: Record<CloudKind, [MessageKey, MessageKey]> = {
  list: ['profile.cloudList', 'profile.cloudListSub'],
  health: ['profile.cloudHealth', 'profile.cloudHealthSub'],
  location: ['profile.cloudLocation', 'profile.cloudLocationSub'],
  notes: ['profile.cloudNotes', 'profile.cloudNotesSub'],
  background: ['profile.cloudBackground', 'profile.cloudBackgroundSub'],
};

/**
 * Explicit, per-type consent before anything goes to Google (App Review 5.1.2(i)).
 * Each kind of personal data is off until the person turns it on.
 */
function CloudConsentCard({ onStop }: { onStop: () => void }) {
  const c = useTheme();
  const t = useT();
  const saved = useCloudConsent();
  // Before agreeing, choices are a draft. After, each switch saves at once.
  const [pending, setDraft] = useState<CloudConsent>(saved);
  const draft = saved.agreed ? saved : pending;
  const toggle = (k: CloudKind, v: boolean) => {
    const next = { ...draft, [k]: v };
    if (saved.agreed) saveCloudConsent(next);
    else setDraft(next);
  };
  return (
    <Card>
      <H level={3}>{t('profile.cloudTitle')}</H>
      <Text style={{ color: c.text, fontSize: 15, lineHeight: 21 }}>{t('profile.cloudAlways')}</Text>
      <Muted>{t('profile.cloudPick')}</Muted>
      {CLOUD_KINDS.map((k) => (
        <View key={k} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 }}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ color: c.text, fontSize: 16, fontWeight: '600' }}>{t(KIND_TEXT[k][0])}</Text>
            <Muted style={{ fontSize: 13.5 }}>{t(KIND_TEXT[k][1])}</Muted>
          </View>
          <Switch
            testID={`cloud-${k}`}
            accessibilityLabel={`${t(KIND_TEXT[k][0])}. ${t(KIND_TEXT[k][1])}`}
            value={draft[k]}
            onValueChange={(v) => toggle(k, v)}
          />
        </View>
      ))}
      <Muted style={{ fontSize: 13 }}>{t('profile.cloudFree')}</Muted>
      {saved.agreed ? (
        <>
          <Muted style={{ fontSize: 13 }}>{t('profile.cloudAgreed', { date: new Date(saved.at).toLocaleDateString() })}</Muted>
          <Button testID="cloud-stop" title={t('profile.cloudStop')} variant="ghost" onPress={onStop} />
        </>
      ) : (
        <Button testID="cloud-agree" title={t('profile.cloudAgree')} onPress={() => saveCloudConsent({ ...draft, agreed: true, at: Date.now() })} />
      )}
    </Card>
  );
}

/** Choose where AI answers come from: Gemma on the phone (private, free) or Google's cloud with the person's own key. */
export default function AISettings() {
  const c = useTheme();
  const t = useT();
  const ai = useAI();
  const consent = useCloudConsent();
  const [key, setKeyText] = useState('');
  const [saved, setSaved] = useState(false);
  const [models, setModels] = useState<CloudModel[]>([]);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [downloaded, setDownloaded] = useState(false);

  const refresh = async (k?: string | null) => {
    const kk = k ?? (await getKey());
    setSaved(!!kk);
    if (!kk) return setModels([]);
    try {
      setModels(await listModels(kk));
      setMsg('');
    } catch (e: any) {
      setMsg(e.message);
    }
  };

  useEffect(() => {
    getKey().then(refresh);
  }, []);
  useEffect(() => {
    aiDownloaded().then(setDownloaded);
  }, [ai.deviceModel]);

  const pickDevice = async (id: DeviceModel['id']) => {
    await chooseDeviceModel(id);
    await chooseEngine('device');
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
      setModels(list);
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
          await resetCloudConsent();
          await loadEngine();
          setSaved(false);
          setModels([]);
        },
      },
    ]);

  /** Take back consent: answers come from the phone again. */
  const stopCloud = async () => {
    await resetCloudConsent();
    await chooseEngine('device');
  };

  const gemma = models.filter((m) => m.family === 'gemma');
  const gemini = models.filter((m) => m.family === 'gemini');

  return (
    <Screen noTopInset>
      <H level={3}>Where answers come from</H>
      <SuperHealthAICard />
      <Card>
        <H level={3}>Private mode</H>
        <Muted style={{ fontSize: 13.5 }}>The AI runs only on this phone. Nothing leaves it, and it’s free. Pick a size:</Muted>
        {DEVICE_MODELS.map((m) => (
          <View key={m.id} style={{ gap: 2 }}>
            <Chip
              label={`${m.name} · ${m.sizeGB} GB`}
              selected={ai.engine === 'device' && ai.deviceModel === m.id}
              onPress={() => pickDevice(m.id)}
            />
            <Muted style={{ fontSize: 12.5, marginLeft: 4 }}>{m.blurb}</Muted>
          </View>
        ))}
        <Muted style={{ fontSize: 13.5 }}>
          {aiSupported()
            ? downloaded
              ? 'Downloaded on this phone.'
              : `Needs a one-time ${MODEL.sizeGB} GB download.`
            : 'The on-phone AI needs the full app on an iPhone.'}
        </Muted>
        {downloaded ? (
          <Button
            title={`Remove ${MODEL.name} (frees ${MODEL.sizeGB} GB)`}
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
            <Button title="Get a key at aistudio.google.com" variant="ghost" onPress={() => openLink(KEY_URL)} />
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

      {saved ? <CloudConsentCard key={consent.agreed ? 'agreed' : 'asking'} onStop={stopCloud} /> : null}

      {models.length && !consent.agreed ? <Muted>{t('profile.cloudNeedAgree')}</Muted> : null}
      {models.length && consent.agreed ? (
        <Card>
          <H level={3}>Pick a Google model</H>
          {gemma.length ? <Muted style={{ fontSize: 13.5 }}>Gemma (open models, usually cheapest)</Muted> : null}
          <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
            {gemma.map((m) => (
              <Chip key={m.id} label={m.label} selected={ai.engine === m.id} onPress={() => chooseEngine(m.id)} />
            ))}
          </View>
          {gemini.length ? <Muted style={{ fontSize: 13.5 }}>Gemini</Muted> : null}
          <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
            {gemini.map((m) => (
              <Chip key={m.id} label={m.label} selected={ai.engine === m.id} onPress={() => chooseEngine(m.id)} />
            ))}
          </View>
          <Muted style={{ fontSize: 12.5 }}>This list comes from Google and shows the models your key can use.</Muted>
        </Card>
      ) : null}
    </Screen>
  );
}

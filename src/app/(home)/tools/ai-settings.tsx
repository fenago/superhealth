import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, Text, TextInput, View } from 'react-native';

import { openLink } from '@/components/rich-text';
import { Button, Card, Chip, H, Muted, Screen } from '@/components/ui';
import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { aiDownloaded, aiSupported, chooseDeviceModel, chooseEngine, DEVICE_MODELS, loadEngine, MODEL, removeAI, useAI, type DeviceModel } from '@/lib/ai';
import { clearKey, getKey, KEY_URL, listModels, setKey, type CloudModel } from '@/lib/cloud-ai';

/** Choose where AI answers come from: Gemma on the phone (private, free) or Google's cloud with the person's own key. */
export default function AISettings() {
  const c = useTheme();
  const ai = useAI();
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
          await loadEngine();
          setSaved(false);
          setModels([]);
        },
      },
    ]);

  const gemma = models.filter((m) => m.family === 'gemma');
  const gemini = models.filter((m) => m.family === 'gemini');

  return (
    <Screen noTopInset>
      <Card>
        <H level={3}>Where answers come from</H>
        <Muted style={{ fontSize: 13.5 }}>On this phone (private and free). Pick a size:</Muted>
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
            • Your questions, photos and the summary of your list are sent to Google to answer them.{'\n'}• Google may charge your key; check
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

      {models.length ? (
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

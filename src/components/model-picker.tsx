import { useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';

import { DownloadPrecautions } from '@/components/ai-ui';
import { Icon } from '@/components/calm';
import { Muted } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { aiSupported, chooseDeviceModel, chooseEngine, cloudProvider, DEVICE_MODELS, deviceFits, modelOnPhone, needRamGB, startAI, useAI, type DeviceModel } from '@/lib/ai';
import type { CloudProvider } from '@/lib/consent';
import type { ModelList } from '@/lib/model-cache';
import { COMPANY } from '@/lib/model-now';
import type { Tier } from '@/lib/model-pick';

const TIER: Record<Tier, MessageKey> = { best: 'ai.tierBest', balanced: 'ai.tierBalanced', fast: 'ai.tierFast', gemma: 'ai.tierGemma', other: 'ai.tierOther' };

/** The quiet model name by the chat box. Tap it to change the model right here (ModelChoices). */
export function ModelToggle({ name, open, onPress }: { name: string; open: boolean; onPress: () => void }) {
  const c = useTheme();
  const t = useT();
  return (
    <Pressable
      testID="model-toggle"
      accessibilityRole="button"
      accessibilityLabel={t('voice.mdLabel', { name })}
      accessibilityState={{ expanded: open }}
      onPress={onPress}
      hitSlop={{ top: 8, bottom: 8, left: 4, right: 6 }}
      style={{ minHeight: 28, flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
      <Text numberOfLines={1} style={[Type.caption1, { color: c.textSecondary, fontWeight: '400', flexShrink: 1 }]}>{name}</Text>
      <Icon sf={open ? 'chevron.up' : 'chevron.down'} size={9} color={c.textSecondary} />
    </Pressable>
  );
}

/**
 * Change the model without leaving the chat: the two sizes on the phone, then the models of each key the
 * person saved and agreed to. Adding a key stays in AI settings, where each kind of data is agreed to.
 */
export function ModelChoices({ lists, locked, onSettings }: { lists: Partial<Record<CloudProvider, ModelList>>; /** An answer is being written. */ locked: boolean; onSettings: () => void }) {
  const c = useTheme();
  const t = useT();
  const ai = useAI();
  const [all, setAll] = useState<CloudProvider | null>(null);
  const now = cloudProvider(ai);
  const supported = aiSupported();

  const switchSize = async (m: DeviceModel) => {
    await chooseEngine('device');
    await chooseDeviceModel(m.id);
    // Not on the phone and nothing answering: startAI checks Wi-Fi and free space before it downloads.
    void startAI();
  };
  const pickSize = (m: DeviceModel) => {
    if (modelOnPhone(m.id)) return void switchSize(m);
    Alert.alert(t('voice.mdGetTitle', { size: String(m.sizeGB) }), t('voice.mdGetBody'), [
      { text: t('ai.cancel'), style: 'cancel' },
      { text: t('voice.mdGet'), onPress: () => void switchSize(m) },
    ]);
  };

  return (
    <View testID="model-choices" style={{ paddingVertical: 10, gap: 4 }}>
      <Text accessibilityRole="header" style={[Type.subheadline, { color: c.text, fontWeight: '600' }]}>{t('voice.mdTitle')}</Text>
      {locked ? <Muted testID="model-locked" style={{ fontSize: 12.5 }}>{t('voice.mdWait')}</Muted> : null}

      <Group title={t('voice.mdPhone')} />
      {DEVICE_MODELS.map((m) => {
        const fits = supported && deviceFits(m.id);
        const sub = !supported ? t('ai.privateUnsupported') : !fits ? t('ai.notThisPhone', { need: String(needRamGB(m.id)) }) : modelOnPhone(m.id) ? t(m.id === 'e4b' ? 'ai.e4bBlurb' : 'ai.e2bBlurb') : t('voice.mdNeedsGet', { size: String(m.sizeGB) });
        return <Row key={m.id} testID={`model-${m.id}`} name={`Gemma 4 ${t(m.id === 'e4b' ? 'ai.modelE4b' : 'ai.modelE2b')}`} sub={sub} on={!now && ai.deviceModel === m.id} live={ai.status !== 'off' && ai.status !== 'error'} off={locked || !fits} onPress={() => pickSize(m)} />;
      })}
      <View accessibilityLiveRegion="polite" style={{ gap: 4 }}>
        {ai.switching ? <Muted style={{ fontSize: 12.5 }}>{t('ai.switching', { pct: Math.round(ai.switching.progress * 100) })}</Muted> : null}
        {!now && ai.status === 'downloading' ? <Muted style={{ fontSize: 12.5 }}>{t('ai.privateDownloading', { pct: Math.round(ai.progress * 100) })}</Muted> : null}
        {!now && ai.status === 'loading' ? <Muted style={{ fontSize: 12.5 }}>{t('ai.privateLoading')}</Muted> : null}
        {!now && ai.status === 'error' ? <Text style={[Type.caption1, { color: c.danger }]}>{ai.error}</Text> : null}
        {ai.switchNote ? <Text style={[Type.caption1, { color: c.danger }]}>{t(ai.switchNote === 'memory' ? 'ai.switchBackMemory' : 'ai.switchBackFailed')}</Text> : null}
        {!now ? <DownloadPrecautions /> : null}
      </View>

      {(Object.keys(COMPANY) as CloudProvider[]).map((p) => {
        const list = lists[p]?.curated;
        if (!list?.all.length) return null;
        const picks = list.choices.length ? list.choices : list.all;
        const mine = list.all.find((m) => m.id === ai.engine);
        const shown = all === p ? list.all : mine && !picks.some((m) => m.id === mine.id) ? [mine, ...picks] : picks;
        return (
          <View key={p}>
            <Group title={t('voice.mdCloud', { company: COMPANY[p] })} />
            {shown.map((m) => (
              <Row key={m.id} testID={`model-${m.id}`} name={m.name} sub={t(TIER[m.tier])} on={now === p && ai.engine === m.id} off={locked} onPress={() => void chooseEngine(m.id)} />
            ))}
            {list.all.length > picks.length ? <Link testID={`model-all-${p}`} label={t(all === p ? 'ai.modelShowFewer' : 'ai.modelShowAll')} onPress={() => setAll(all === p ? null : p)} /> : null}
          </View>
        );
      })}
      <Link testID="model-settings" label={t('voice.mdSettings')} onPress={onSettings} />
    </View>
  );
}

function Group({ title }: { title: string }) {
  const c = useTheme();
  return <Text style={[Type.caption1, { color: c.textSecondary, paddingTop: 8 }]}>{title}</Text>;
}

function Row({ name, sub, on, live = true, off, onPress, testID }: { name: string; sub: string; on: boolean; /** The chosen one is running (or on its way): nothing to do on a tap. */ live?: boolean; off: boolean; onPress: () => void; testID: string }) {
  const c = useTheme();
  return (
    <Pressable testID={testID} accessibilityRole="radio" accessibilityLabel={`${name}. ${sub}`} accessibilityState={{ selected: on, disabled: off || (on && live) }} disabled={off || (on && live)} onPress={onPress} style={({ pressed }) => ({ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6, opacity: off && !on ? 0.5 : pressed ? 0.6 : 1 })}>
      <View style={{ flex: 1 }}>
        <Text style={[Type.footnote, { color: c.text, fontWeight: on ? '700' : '500' }]}>{name}</Text>
        <Text style={[Type.caption1, { color: c.textSecondary, fontWeight: '400' }]}>{sub}</Text>
      </View>
      {on ? <Icon sf="checkmark" size={15} color={c.primary} /> : null}
    </Pressable>
  );
}

function Link({ label, onPress, testID }: { label: string; onPress: () => void; testID: string }) {
  const c = useTheme();
  return (
    <Pressable testID={testID} accessibilityRole="button" onPress={onPress} style={{ minHeight: 44, justifyContent: 'center' }}>
      <Text style={[Type.footnote, { color: c.link, fontWeight: '600' }]}>{label}</Text>
    </Pressable>
  );
}

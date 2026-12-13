import { useState } from 'react';
import { Switch, Text, View } from 'react-native';

import { Button, Card, H, Muted } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { chooseEngine, turnOnSuperHealthAI } from '@/lib/ai';
import { AI_PROVIDER_NAME, aiCloudAvailable } from '@/lib/ai-cloud';
import { CLOUD_KINDS, resetCloudConsent, saveCloudConsent, useCloudConsent, type CloudConsent, type CloudKind } from '@/lib/consent';

const KIND_TEXT: Record<CloudKind, [MessageKey, MessageKey]> = {
  list: ['profile.cloudList', 'profile.cloudListSub'],
  health: ['profile.cloudHealth', 'profile.cloudHealthSub'],
  location: ['profile.cloudLocation', 'profile.cloudLocationSub'],
  notes: ['profile.cloudNotes', 'profile.cloudNotesSub'],
  background: ['profile.cloudBackground', 'profile.cloudBackgroundSub'],
};

/**
 * Consent for Super Health AI (App Review 5.1.2(i)): names who gets the data, then the same five
 * per-type switches as the Google key, all off until turned on. Agreeing switches answers to it.
 * Used by the first-open AI gate (ai-ui.tsx) and AI settings.
 */
export function SuperHealthAICard({ onDone }: { onDone?: () => void }) {
  const c = useTheme();
  const t = useT();
  const saved = useCloudConsent('superhealth');
  const [pending, setDraft] = useState<CloudConsent>(saved);
  const draft = saved.agreed ? saved : pending;
  if (!aiCloudAvailable) return <Muted>{t('ai.cloudNotReady')}</Muted>;
  const toggle = (k: CloudKind, v: boolean) => {
    const next = { ...draft, [k]: v };
    if (saved.agreed) saveCloudConsent(next, 'superhealth');
    else setDraft(next);
  };
  const agree = async () => {
    await saveCloudConsent({ ...draft, agreed: true, at: Date.now() }, 'superhealth');
    await turnOnSuperHealthAI();
    onDone?.();
  };
  const stop = async () => {
    await resetCloudConsent('superhealth');
    await chooseEngine('device');
  };
  return (
    <Card testID="sh-ai-consent">
      <H level={3}>{t('ai.cloudTitle')}</H>
      <Text style={{ color: c.text, fontSize: 15, lineHeight: 21 }}>{t('ai.cloudAlways', { provider: AI_PROVIDER_NAME })}</Text>
      <Muted>{t('ai.cloudPick')}</Muted>
      {CLOUD_KINDS.map((k) => (
        <View key={k} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 }}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ color: c.text, fontSize: 16, fontWeight: '600' }}>{t(KIND_TEXT[k][0])}</Text>
            <Muted style={{ fontSize: 13.5 }}>{t(KIND_TEXT[k][1])}</Muted>
          </View>
          <Switch testID={`sh-cloud-${k}`} accessibilityLabel={`${t(KIND_TEXT[k][0])}. ${t(KIND_TEXT[k][1])}`} value={draft[k]} onValueChange={(v) => toggle(k, v)} />
        </View>
      ))}
      <Muted style={{ fontSize: 13 }}>{t('ai.cloudLimit')}</Muted>
      {saved.agreed ? (
        <>
          <Muted style={{ fontSize: 13 }}>{t('ai.cloudAgreed', { date: new Date(saved.at).toLocaleDateString() })}</Muted>
          <Button testID="sh-cloud-stop" title={t('ai.cloudStop')} variant="ghost" onPress={stop} />
        </>
      ) : (
        <Button testID="sh-cloud-agree" title={t('ai.cloudAgree')} onPress={agree} />
      )}
    </Card>
  );
}

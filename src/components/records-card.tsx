import { router } from 'expo-router';
import { useState } from 'react';
import { Platform } from 'react-native';

import { Button, Card, H, Muted } from '@/components/ui';
import { useT } from '@/i18n';
import { success } from '@/lib/haptics';
import { usePeople } from '@/lib/people';
import { pickRecordsFile, type RecordsResult } from '@/lib/records-import';

/**
 * Hospital records into the person's graph (version 2, Phase 6): pick the FHIR file a patient portal
 * gives ("download my record"). Everything lands as suggestions in the person shown, to confirm.
 */
export function RecordsCard() {
  const t = useT();
  const { people, active } = usePeople();
  const who = people.find((p) => p.id === active);
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<RecordsResult | 'unreadable' | null>(null);
  if (Platform.OS === 'web') return null;

  const pick = async () => {
    setBusy(true);
    try {
      const r = await pickRecordsFile(active);
      if (r) setOut(r);
      if (r && r !== 'unreadable' && r.added) success();
    } catch {
      setOut('unreadable');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <H level={3}>{t('care.recTitle')}</H>
      <Muted>{t('care.recWhat')}</Muted>
      {who && who.id !== 'me' ? <Muted>{t('care.recFor', { name: who.name })}</Muted> : null}
      <Button testID="records-pick" title={busy ? t('care.recReading') : t('care.recPick')} onPress={() => !busy && pick()} />
      {out === 'unreadable' ? <Muted>{t('care.recBad')}</Muted> : null}
      {out && out !== 'unreadable' ? (
        <>
          <Muted>{out.added ? t('care.recAdded', { n: out.added }) : t('care.recNone')}</Muted>
          {out.added ? <Button title={t('care.recReview')} variant="ghost" onPress={() => router.push('/you')} /> : null}
        </>
      ) : null}
    </Card>
  );
}

import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import { AddToCalendar } from '@/components/add-to-calendar';
import { NextSteps } from '@/components/feature-ui';
import { SavedToRecord } from '@/components/saved-to-record';
import { Field, Label } from '@/components/tool-ui';
import { Button, Card, Chip, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { morningOf } from '@/lib/calendar';
import { dbAvailable } from '@/lib/db';
import { success } from '@/lib/haptics';
import { usePeople } from '@/lib/people';
import type { RecordState } from '@/lib/readings';
import { addRefill, loadRefills, refillDaysLeft as daysLeft, refillRunsOut as runOut, removeRefill, type Refill } from '@/lib/refills';
import { addReminder, askPermission, supported } from '@/lib/reminders';
import { isSensitiveName } from '@/lib/sensitive';

const DAY = 86_400_000;

/** Know when each medicine runs out and get reminded a few days before. */
export default function Refills() {
  const c = useTheme();
  const t = useT();
  const { active } = usePeople();
  const [list, setList] = useState<Refill[]>([]);
  // Opened from a medicine: its name is already filled in.
  const params = useLocalSearchParams<{ name?: string }>();
  const [name, setName] = useState(String(params.name ?? ''));
  const [count, setCount] = useState('30');
  const [perDay, setPerDay] = useState(1);
  const [ago, setAgo] = useState(0);
  const [warn, setWarn] = useState(5);

  // Each countdown is a prescription in the person's record, linked to the medicine (lib/refills.ts).
  const reload = useCallback(() => loadRefills(active).then(setList).catch(() => setList([])), [active]);
  useEffect(() => {
    reload();
  }, [reload]);
  const [rec, setRec] = useState<RecordState>(null);

  const add = async () => {
    const n = parseInt(count, 10);
    if (!name.trim() || !n) return;
    const r = { name: name.trim(), count: n, perDay, filled: Date.now() - ago * DAY, reminderId: undefined as string | undefined };
    const at = runOut(r) - warn * DAY;
    if (supported && at > Date.now() && (await askPermission())) {
      const d = new Date(at);
      d.setHours(10, 0, 0, 0);
      // A private medicine (HIV, PrEP, opioid treatment…) is never named on a lock screen.
      const rems = await addReminder({ title: `Refill ${isSensitiveName(r.name) ? 'a medicine' : r.name}: about ${warn} days left`, repeat: 'once', hour: 10, minute: 0, date: d.getTime() });
      r.reminderId = rems[rems.length - 1]?.id;
    }
    const ok = await addRefill(r, active, 'refills').then(
      () => true,
      () => false,
    );
    await reload();
    setRec(ok ? (dbAvailable ? 'saved' : null) : 'failed');
    setName('');
    if (ok) success();
  };

  const remove = async (r: Refill) => {
    await removeRefill(r).catch(() => {});
    await reload();
  };

  const refilled = async (r: Refill) => {
    await remove(r);
    setName(r.name);
    setCount(String(r.count));
    setPerDay(r.perDay);
    setAgo(0);
  };

  return (
    <Screen noTopInset>
      <Muted>{t('toolsb.refIntro')}</Muted>
      {list.map((r) => {
        const d = daysLeft(r);
        return (
          <Card key={r.id} style={d <= 5 ? { borderColor: c.danger } : undefined}>
            <Text style={{ color: c.text, fontWeight: '800', fontSize: 16.5 }}>{r.name}</Text>
            <Text style={{ color: d <= 5 ? c.danger : c.text, fontSize: 15 }}>
              {d > 0 ? t('toolsb.refLeft', { count: d, date: new Date(runOut(r)).toLocaleDateString() }) : t('toolsb.refOut')}
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              <Button title={t('toolsb.refRefilled')} variant="ghost" onPress={() => refilled(r)} />
              <Button title={t('medicine.cheaperFor')} variant="ghost" onPress={() => router.push({ pathname: '/tools/cheaper', params: { q: r.name } })} />
              <Button title={t('toolsb.refRemove')} variant="ghost" onPress={() => remove(r)} />
            </View>
            {d > 0 ? <AddToCalendar kind="refill" med={r.name} start={morningOf(runOut(r))} label={t('share.calAddRefill')} testID={`refill-cal-${r.id}`} /> : null}
          </Card>
        );
      })}
      <Card>
        <Label>{t('toolsb.refMedicine')}</Label>
        <Field value={name} onChangeText={setName} placeholder={t('medicine.refillPlaceholder')} />
        <Label>{t('toolsb.refHowMany')}</Label>
        <Field value={count} onChangeText={(v) => setCount(v.replace(/\D/g, ''))} keyboardType="number-pad" style={{ width: 110 }} />
        <Label>{t('medicine.pillsPerDay')}</Label>
        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
          {[0.5, 1, 2, 3, 4].map((n) => (
            <Chip key={n} label={n === 0.5 ? '½' : String(n)} selected={perDay === n} onPress={() => setPerDay(n)} />
          ))}
        </View>
        <Label>{t('toolsb.refWhen')}</Label>
        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
          {[
            [0, t('toolsb.refToday')],
            [7, t('toolsb.refWeekAgo')],
            [14, t('toolsb.ref2WeeksAgo')],
            [21, t('toolsb.ref3WeeksAgo')],
          ].map(([n, l]) => (
            <Chip key={n} label={String(l)} selected={ago === n} onPress={() => setAgo(Number(n))} />
          ))}
        </View>
        <Label>{t('toolsb.refRemindMe')}</Label>
        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
          {[3, 5, 7, 10].map((n) => (
            <Chip key={n} label={t('toolsb.refDaysBefore', { n })} selected={warn === n} onPress={() => setWarn(n)} />
          ))}
        </View>
        <Button title={t('toolsb.refAdd')} onPress={add} testID="refill-add" />
        <SavedToRecord state={rec} testID="refill-saved" />
        <Muted>{t('toolsb.refTip')}</Muted>
      </Card>
      <NextSteps id="refills" />
    </Screen>
  );
}

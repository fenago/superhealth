import AsyncStorage from '@/lib/store';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import { AddToCalendar } from '@/components/add-to-calendar';
import { NextSteps } from '@/components/feature-ui';
import { Field, Label } from '@/components/tool-ui';
import { Button, Card, Chip, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { morningOf } from '@/lib/calendar';
import { success } from '@/lib/haptics';
import { addReminder, askPermission, removeReminder, supported } from '@/lib/reminders';

const KEY = 'hsl-refills';
type Refill = { id: string; name: string; count: number; perDay: number; filled: number; reminderId?: string };
const DAY = 86_400_000;

const runOut = (r: Refill) => r.filled + Math.floor(r.count / r.perDay) * DAY;
const daysLeft = (r: Refill) => Math.ceil((runOut(r) - Date.now()) / DAY);

/** Know when each medicine runs out and get reminded a few days before. */
export default function Refills() {
  const c = useTheme();
  const t = useT();
  const [list, setList] = useState<Refill[]>([]);
  const [name, setName] = useState('');
  const [count, setCount] = useState('30');
  const [perDay, setPerDay] = useState(1);
  const [ago, setAgo] = useState(0);
  const [warn, setWarn] = useState(5);

  useEffect(() => {
    AsyncStorage.getItem(KEY).then((s) => setList(s ? JSON.parse(s) : []));
  }, []);
  const save = (l: Refill[]) => {
    setList(l);
    AsyncStorage.setItem(KEY, JSON.stringify(l));
  };

  const add = async () => {
    const n = parseInt(count, 10);
    if (!name.trim() || !n) return;
    const r: Refill = { id: String(Date.now()), name: name.trim(), count: n, perDay, filled: Date.now() - ago * DAY };
    const at = runOut(r) - warn * DAY;
    if (supported && at > Date.now() && (await askPermission())) {
      const d = new Date(at);
      d.setHours(10, 0, 0, 0);
      const rems = await addReminder({ title: `Refill ${r.name}: about ${warn} days left`, repeat: 'once', hour: 10, minute: 0, date: d.getTime() });
      r.reminderId = rems[rems.length - 1]?.id;
    }
    save([...list, r].sort((a, b) => runOut(a) - runOut(b)));
    setName('');
    success();
  };

  const remove = async (r: Refill) => {
    if (r.reminderId) await removeReminder(r.reminderId);
    save(list.filter((x) => x.id !== r.id));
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
      <Muted>Running out of a medicine can be dangerous. Add each one and Super Health tells you when it runs out and reminds you before it does.</Muted>
      {list.map((r) => {
        const d = daysLeft(r);
        return (
          <Card key={r.id} style={d <= 5 ? { borderColor: c.danger } : undefined}>
            <Text style={{ color: c.text, fontWeight: '800', fontSize: 16.5 }}>{r.name}</Text>
            <Text style={{ color: d <= 5 ? c.danger : c.text, fontSize: 15 }}>
              {d > 0 ? `About ${d} day${d === 1 ? '' : 's'} left · runs out ${new Date(runOut(r)).toLocaleDateString()}` : 'Should be out now. Refill today.'}
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              <Button title="I refilled it" variant="ghost" onPress={() => refilled(r)} />
              <Button title={t('medicine.cheaperFor')} variant="ghost" onPress={() => router.push({ pathname: '/tools/cheaper', params: { q: r.name } })} />
              <Button title="Remove" variant="ghost" onPress={() => remove(r)} />
            </View>
            {d > 0 ? <AddToCalendar kind="refill" med={r.name} start={morningOf(runOut(r))} label={t('share.calAddRefill')} testID={`refill-cal-${r.id}`} /> : null}
          </Card>
        );
      })}
      <Card>
        <Label>Medicine</Label>
        <Field value={name} onChangeText={setName} placeholder={t('medicine.refillPlaceholder')} />
        <Label>How many pills (or doses) did you get?</Label>
        <Field value={count} onChangeText={(v) => setCount(v.replace(/\D/g, ''))} keyboardType="number-pad" style={{ width: 110 }} />
        <Label>{t('medicine.pillsPerDay')}</Label>
        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
          {[0.5, 1, 2, 3, 4].map((n) => (
            <Chip key={n} label={n === 0.5 ? '½' : String(n)} selected={perDay === n} onPress={() => setPerDay(n)} />
          ))}
        </View>
        <Label>When did you fill it?</Label>
        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
          {[
            [0, 'Today'],
            [7, 'A week ago'],
            [14, '2 weeks ago'],
            [21, '3 weeks ago'],
          ].map(([n, l]) => (
            <Chip key={n} label={String(l)} selected={ago === n} onPress={() => setAgo(Number(n))} />
          ))}
        </View>
        <Label>Remind me</Label>
        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
          {[3, 5, 7, 10].map((n) => (
            <Chip key={n} label={`${n} days before`} selected={warn === n} onPress={() => setWarn(n)} />
          ))}
        </View>
        <Button title="Add" onPress={add} testID="refill-add" />
        <Muted>Ask your pharmacy about a 90-day supply and automatic refills. Many insurance plans let you refill a few days early.</Muted>
      </Card>
      <NextSteps id="refills" />
    </Screen>
  );
}

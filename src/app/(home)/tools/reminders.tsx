import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, Pressable, Text, TextInput, View } from 'react-native';

import { EmptyState } from '@/components/empty-state';
import { NextSteps } from '@/components/feature-ui';
import { Button, Card, Chip, H, Muted, Screen } from '@/components/ui';
import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import Engine from '@/lib/engine';
import { success } from '@/lib/haptics';
import { loadForm, toProfile } from '@/lib/profile';
import { addReminder, askPermission, describe, loadReminders, removeReminder, supported, upcoming, WEEKDAYS, type Reminder, type Repeat } from '@/lib/reminders';

const QUICK: MessageKey[] = ['toolsb.remQuickMeds', 'toolsb.remQuickBp', 'toolsb.remQuickWalk', 'toolsb.remQuickWater', 'toolsb.remQuickRefill'];
const LATER: [MessageKey, number][] = [
  ['toolsb.remIn1Week', 7],
  ['toolsb.remIn1Month', 30],
  ['toolsb.remIn3Months', 91],
  ['toolsb.remIn6Months', 182],
  ['toolsb.remIn1Year', 365],
];

function Stepper({ label, value, onChange }: { label: string; value: string; onChange: (d: number) => void }) {
  const c = useTheme();
  const tr = useT();
  const btn = (t: string, d: number) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={d > 0 ? tr('toolsb.remLater', { label }) : tr('toolsb.remEarlier', { label })}
      onPress={() => onChange(d)}
      style={({ pressed }) => ({ width: 40, height: 40, borderRadius: 20, borderWidth: 1, borderColor: c.line, alignItems: 'center', justifyContent: 'center', backgroundColor: c.surface, opacity: pressed ? 0.7 : 1 })}>
      <Text style={{ color: c.accent, fontSize: 20, fontWeight: '700' }}>{t}</Text>
    </Pressable>
  );
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      {btn('−', -1)}
      <Text style={{ color: c.text, fontSize: 22, fontWeight: '800', minWidth: 110, textAlign: 'center' }}>{value}</Text>
      {btn('+', 1)}
    </View>
  );
}

export default function Reminders() {
  const c = useTheme();
  const t = useT();
  const [list, setList] = useState<Reminder[]>([]);
  const [ideas, setIdeas] = useState<string[]>([]);
  const params = useLocalSearchParams<{ title?: string; repeat?: Repeat }>();
  const [title, setTitle] = useState(params.title ?? t('toolsb.remQuickMeds'));
  const [repeat, setRepeat] = useState<Repeat>(params.repeat ?? 'daily');
  const [mins, setMins] = useState(9 * 60); // time of day in minutes
  const [weekday, setWeekday] = useState(2);
  const [days, setDays] = useState(30);

  useFocusEffect(
    useCallback(() => {
      loadReminders().then((l) => setList(upcoming(l)));
      // Ideas from the user's own list: tests and shots to ask about.
      loadForm().then((f) => {
        if (!f || !f.age) return setIdeas([]);
        const o = Engine.plan(toProfile(f));
        setIdeas(o.tests.slice(0, 6).map((x) => x.r[1]));
      });
    }, []),
  );

  const time = new Date(2000, 0, 1, Math.floor(mins / 60), mins % 60).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

  const save = async () => {
    if (!title.trim()) return;
    if (!(await askPermission())) {
      Alert.alert(t('toolsb.remNotifOff'), t('toolsb.remNotifOffBody'));
      return;
    }
    const hour = Math.floor(mins / 60);
    const minute = mins % 60;
    let date: number | undefined;
    if (repeat === 'once') {
      const d = new Date();
      d.setDate(d.getDate() + days);
      d.setHours(hour, minute, 0, 0);
      date = d.getTime();
    }
    setList(upcoming(await addReminder({ title: title.trim(), repeat, hour, minute, weekday, date })));
    success();
  };

  const remove = (r: Reminder) =>
    Alert.alert(t('toolsb.remDeleteQ'), r.title, [
      { text: t('toolsb.remCancel'), style: 'cancel' },
      { text: t('toolsb.remDelete'), style: 'destructive', onPress: async () => setList(upcoming(await removeReminder(r.id))) },
    ]);

  if (!supported) {
    return (
      <Screen noTopInset>
        <Card>
          <H level={3}>{t('toolsb.remNeedsApp')}</H>
          <Muted>{t('toolsb.remNeedsAppBody')}</Muted>
        </Card>
      </Screen>
    );
  }

  return (
    <Screen noTopInset>
      {list.length ? (
        <Card>
          <H level={3}>{t('toolsb.remYours')}</H>
          {list.map((r) => (
            <View key={r.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6, borderTopWidth: 1, borderTopColor: c.line }}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={{ color: c.text, fontSize: 15.5, fontWeight: '600' }}>{r.title}</Text>
                <Muted style={{ fontSize: 13.5 }}>{describe(r)}</Muted>
              </View>
              <Pressable accessibilityRole="button" accessibilityLabel={t('toolsb.remDeleteA11y', { title: r.title })} onPress={() => remove(r)} hitSlop={8}>
                <Text style={{ color: c.danger, fontWeight: '700' }}>{t('toolsb.remDelete')}</Text>
              </Pressable>
            </View>
          ))}
        </Card>
      ) : (
        <EmptyState sf="bell" emoji="🔔" title={t('toolsb.remEmpty')} body={t('toolsb.remEmptyBody')} />
      )}

      <Card style={{ gap: 12 }}>
        <H level={3}>{t('toolsb.remNew')}</H>
        <TextInput
          testID="rem-title"
          value={title}
          onChangeText={setTitle}
          placeholder={t('toolsb.remPh')}
          placeholderTextColor={c.textSecondary}
          style={{ borderWidth: 1, borderColor: c.line, borderRadius: Radius.md, paddingHorizontal: 14, paddingVertical: 11, color: c.text, backgroundColor: c.surface, fontSize: 15.5 }}
        />
        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
          {QUICK.map((q) => (
            <Chip key={q} label={t(q)} selected={title === t(q)} onPress={() => setTitle(t(q))} />
          ))}
        </View>
        {ideas.length ? (
          <View style={{ gap: 6 }}>
            <Muted style={{ fontSize: 13.5 }}>{t('toolsb.remFromList')}</Muted>
            <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
              {ideas.map((q) => (
                <Chip
                  key={q}
                  label={q}
                  selected={title === t('toolsb.remAskDoctor', { x: q })}
                  onPress={() => {
                    setTitle(t('toolsb.remAskDoctor', { x: q }));
                    setRepeat('once');
                  }}
                />
              ))}
            </View>
          </View>
        ) : null}

        <View style={{ flexDirection: 'row', gap: 6 }}>
          {(
            [
              ['daily', 'toolsb.remEveryDay'],
              ['weekly', 'toolsb.remEveryWeek'],
              ['once', 'toolsb.remOneTime'],
            ] as [Repeat, MessageKey][]
          ).map(([k, l]) => (
            <Chip key={k} label={t(l)} selected={repeat === k} onPress={() => setRepeat(k)} />
          ))}
        </View>

        {repeat === 'weekly' ? (
          <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
            {WEEKDAYS.map((d, i) => (
              <Chip key={d} label={d} selected={weekday === i + 1} onPress={() => setWeekday(i + 1)} />
            ))}
          </View>
        ) : null}
        {repeat === 'once' ? (
          <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
            {LATER.map(([l, d]) => (
              <Chip key={l} label={t(l)} selected={days === d} onPress={() => setDays(d)} />
            ))}
          </View>
        ) : null}

        <Stepper label={t('toolsb.remTime')} value={time} onChange={(d) => setMins((m) => (m + d * 15 + 24 * 60) % (24 * 60))} />
        <Button testID="rem-save" title={t('toolsb.remSave')} onPress={save} />
      </Card>
      <NextSteps id="reminders" />
    </Screen>
  );
}

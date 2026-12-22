import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Linking, Pressable, Text, TextInput, View } from 'react-native';

import { NextSteps } from '@/components/feature-ui';
import { GlassButton } from '@/components/glass';
import { TrendChart } from '@/components/lab-ui';
import { Card, Chip, H, Muted, Screen } from '@/components/ui';
import { Radius } from '@/constants/theme';
import { DIABETES_SIGNS, type DiabetesSign, type SignLang } from '@/data/diabetes-signs';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { cautionWords, carbsToday, checkups, clock, hhmm, loadDiabetes, minutesOf, planCautions, planNeedsAsk, planWords, REMIND_ROUTE, reminderWords, timeInRange, weeklyMissed, windowNow, type Checkup, type DiabetesData, type DiabetesMedRow } from '@/lib/diabetes';
import { STYLE_DEFAULTS, saveDiabetesPlan, type DiabetesPlan, type EatingStyle } from '@/lib/diabetes-plan';
import { dosesOn, logDose, type Dose } from '@/lib/doses';
import { success } from '@/lib/haptics';
import { useLang } from '@/lib/i18n';
import { intlLocale } from '@/lib/languages';
import { activeId } from '@/lib/people';
import { loadReadings, type Reading } from '@/lib/readings';
import { addReminder, askPermission, loadReminders, removeReminder, supported as remindersSupported, type Reminder } from '@/lib/reminders';
import { todayLocal } from '@/lib/use-care';

const STYLES: EatingStyle[] = ['standard', 'lowcarb', 'keto', 'custom'];
type Draft = { style: EatingStyle; perDay: string; perMeal: string; perSnack: string; net: boolean; hours: boolean; from: number; to: number };
type Status = { state: 'idle' } | { state: 'saving' } | { state: 'saved'; text: string } | { state: 'failed'; why: string };

const num = (s: string) => (/^\d{1,3}$/.test(s.trim()) ? Number(s.trim()) : undefined);
const toDraft = (p: DiabetesPlan | null): Draft => ({
  style: p?.style ?? 'standard',
  perDay: String(p?.perDay ?? (p ? '' : STYLE_DEFAULTS.standard.perDay)),
  perMeal: String(p?.perMeal ?? (p ? '' : STYLE_DEFAULTS.standard.perMeal)),
  perSnack: String(p?.perSnack ?? (p ? '' : STYLE_DEFAULTS.standard.perSnack)),
  net: !!p?.net,
  hours: !!p?.windowStart,
  from: p?.windowStart ? minutesOf(p.windowStart) : 12 * 60,
  to: p?.windowEnd ? minutesOf(p.windowEnd) : 20 * 60,
});
const fromDraft = (d: Draft): Partial<DiabetesPlan> => ({
  style: d.style,
  perDay: num(d.perDay),
  perMeal: num(d.perMeal),
  perSnack: num(d.perSnack),
  net: d.net,
  ...(d.hours ? { windowStart: hhmm(d.from), windowEnd: hhmm(d.to) } : {}),
});
const ymd = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/**
 * The Diabetes page (lib/diabetes.ts, the plan in lib/diabetes-plan.ts, words in i18n/diabetes.ts, signs in
 * data/diabetes-signs.ts): my eating plan, today, my medicines and reminders, my numbers, signs to watch, fasting,
 * swaps and checkups. The plan is one graph record (Save replaces it); "Took it" logs a dose (doses.ts, a series in
 * the graph). Reminder alerts never name the medicine. Reached from a diabetes condition, an A1c, sugar readings and
 * diabetes medicines (next-steps/links.ts), Home's next step, the chat and Tools.
 */
export default function DiabetesPage() {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const locale = intlLocale(lang);
  const params = useLocalSearchParams<{ took?: string }>();
  const [data, setData] = useState<DiabetesData | null>(null);
  const [draft, setDraft] = useState<Draft>(toDraft(null));
  const [readings, setReadings] = useState<Reading[]>([]);
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [doses, setDoses] = useState<Dose[]>([]);
  const [status, setStatus] = useState<Status>({ state: 'idle' });

  const load = useCallback(() => {
    let on = true;
    const pid = activeId();
    const today = todayLocal();
    const days = Array.from({ length: 9 }, (_, i) => ymd(Date.now() - i * 86_400_000));
    Promise.all([
      loadDiabetes(pid, today),
      loadReadings(pid).catch(() => [] as Reading[]),
      loadReminders().catch(() => [] as Reminder[]),
      Promise.all(days.map((d) => dosesOn(d).catch(() => [] as Dose[]))).then((xs) => xs.flat()),
    ])
      .then(([d, r, rem, ds]) => {
        if (!on) return;
        setData(d);
        setDraft(toDraft(d.plan));
        setReadings(r);
        setReminders(rem);
        setDoses(ds);
      })
      .catch(() => {});
    return () => {
      on = false;
    };
  }, []);
  useFocusEffect(load);

  const meds = data?.meds ?? [];
  const cautions = planCautions(fromDraft(draft), meds);
  const busy = status.state === 'saving';

  const save = async () => {
    setStatus({ state: 'saving' });
    try {
      const { dbAvailable } = await import('@/lib/db');
      if (!dbAvailable) throw Object.assign(new Error('no record'), { code: 'norecord' });
      const plan = await saveDiabetesPlan(activeId(), fromDraft(draft), todayLocal());
      setData((d) => (d ? { ...d, plan } : d));
      setStatus({ state: 'saved', text: planWords(plan, t) || t('diabetes.wordsNone') });
      success();
    } catch (e: any) {
      setStatus({ state: 'failed', why: e?.code === 'norecord' ? t('diabetes.noRecord') : (e?.message ?? String(e)) });
    }
  };

  const pickStyle = (s: EatingStyle) => {
    const d = STYLE_DEFAULTS[s];
    setStatus({ state: 'idle' });
    setDraft((x) => (s === 'custom' ? { ...x, style: s } : { ...x, style: s, perDay: String(d.perDay ?? ''), perMeal: String(d.perMeal ?? ''), perSnack: String(d.perSnack ?? ''), net: !!d.net }));
  };
  const setNum = (k: 'perDay' | 'perMeal' | 'perSnack') => (v: string) => {
    setStatus({ state: 'idle' });
    setDraft((x) => ({ ...x, [k]: v.replace(/[^0-9]/g, '').slice(0, 3) }));
  };

  const body = { color: c.text, fontSize: 15.5, lineHeight: 22 } as const;

  return (
    <Screen noTopInset>
      <Muted>{t('diabetes.intro')}</Muted>
      {data && !data.has ? <Muted testID="diabetes-not-on-list">{t('diabetes.notOnList')}</Muted> : null}

      {/* 1. My eating plan */}
      <Card testID="diabetes-plan">
        <H level={3}>{t('diabetes.planTitle')}</H>
        <Text style={body}>{t('diabetes.planHow')}</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {STYLES.map((s) => (
            <Chip key={s} label={t(`diabetes.style_${s}` as MessageKey)} selected={draft.style === s} onPress={() => pickStyle(s)} />
          ))}
        </View>
        {(['perDay', 'perMeal', 'perSnack'] as const).map((k) => (
          <View key={k} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Text style={[body, { flex: 1, fontWeight: '600' }]}>{t(`diabetes.${k}` as MessageKey)}</Text>
            <TextInput
              testID={`diabetes-${k}`}
              value={draft[k]}
              onChangeText={setNum(k)}
              keyboardType="number-pad"
              inputMode="numeric"
              maxLength={3}
              accessibilityLabel={t('diabetes.gramsA11y', { label: t(`diabetes.${k}` as MessageKey) })}
              style={{ minWidth: 76, minHeight: 44, borderWidth: 1, borderColor: c.line, borderRadius: Radius.md, paddingHorizontal: 12, color: c.text, backgroundColor: c.surface, fontSize: 18, fontWeight: '700', textAlign: 'right' }}
            />
            <Text style={[body, { fontWeight: '600' }]} importantForAccessibility="no">
              {t('diabetes.grams')}
            </Text>
          </View>
        ))}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Chip label={t('diabetes.countTotal')} selected={!draft.net} onPress={() => setDraft((x) => ({ ...x, net: false }))} />
          <Chip label={t('diabetes.countNet')} selected={draft.net} onPress={() => setDraft((x) => ({ ...x, net: true }))} />
        </View>
        {draft.net ? <Muted>{t('diabetes.netHelp')}</Muted> : null}

        <H level={3}>{t('diabetes.hoursTitle')}</H>
        <Muted>{t('diabetes.hoursHelp')}</Muted>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Chip label={t('diabetes.hoursOff')} selected={!draft.hours} onPress={() => setDraft((x) => ({ ...x, hours: false }))} />
          <Chip label={t('diabetes.hoursOn')} selected={draft.hours} onPress={() => setDraft((x) => ({ ...x, hours: true }))} />
        </View>
        {draft.hours ? (
          <View style={{ gap: 10 }} testID="diabetes-hours">
            <TimeStepper label={t('diabetes.hoursFrom')} mins={draft.from} locale={locale} onChange={(m) => setDraft((x) => ({ ...x, from: m }))} />
            <TimeStepper label={t('diabetes.hoursTo')} mins={draft.to} locale={locale} onChange={(m) => setDraft((x) => ({ ...x, to: m }))} />
          </View>
        ) : null}

        {cautions.length ? (
          <View accessibilityRole="alert" style={{ gap: 6, borderStartWidth: 4, borderStartColor: c.danger, paddingStart: 10 }} testID="diabetes-cautions">
            {cautions.map((k) => (
              <Text key={`${k.kind}-${k.med}`} style={[body, { fontWeight: '700' }]}>
                ⚠️ {cautionWords(k, t)}
              </Text>
            ))}
            <Text style={[body, { fontWeight: '600' }]}>{t('diabetes.noChange')}</Text>
            <Muted>{t('diabetes.cautionSave')}</Muted>
          </View>
        ) : null}
        {planNeedsAsk(fromDraft(draft)) ? (
          <Text style={[body, { fontWeight: '600' }]} testID="diabetes-ask-first">
            {t('diabetes.cautionWho')}
          </Text>
        ) : null}
        <GlassButton title={busy ? t('diabetes.saving') : t('diabetes.save')} icon="checkmark.circle.fill" disabled={busy} onPress={save} testID="diabetes-save" />
        {status.state === 'saved' || status.state === 'failed' ? (
          <View accessibilityLiveRegion="polite" style={{ gap: 4 }} testID="diabetes-status">
            <Text style={{ color: status.state === 'failed' ? c.danger : c.text, fontSize: 15, fontWeight: '600' }}>
              {status.state === 'failed' ? t('diabetes.saveFail', { why: status.why }) : `✓ ${t('diabetes.saved', { plan: status.text })}`}
            </Text>
            {status.state === 'saved' ? (
              <Pressable accessibilityRole="link" hitSlop={8} onPress={() => router.push('/you/loose' as never)} style={{ minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' }}>
                <Text style={{ color: c.link, fontSize: 15, fontWeight: '600' }}>{t('diabetes.seeIt')}</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </Card>

      {/* 2. Today */}
      <TodayCard data={data} readings={readings} locale={locale} />

      {/* 3. My medicines and reminders */}
      <MedsCard
        dmeds={data?.dmeds ?? []}
        reminders={reminders}
        doses={doses}
        tookId={params.took}
        locale={locale}
        onReminders={setReminders}
        onDose={(d) => setDoses((xs) => [...xs, d])}
      />

      {/* 4. My numbers */}
      <NumbersCard data={data} readings={readings} locale={locale} />

      {/* 5. Signs to watch */}
      <SignsCard lang={lang === 'es' || lang === 'ht' ? lang : 'en'} />

      {/* 6. Fasting */}
      <Card testID="diabetes-fasting">
        <H level={3}>{t('diabetes.fastTitle')}</H>
        {data?.plan?.windowStart ? <Text style={[body, { fontWeight: '700' }]}>{t('diabetes.fastHours', { from: clock(data.plan.windowStart, locale), to: clock(data.plan.windowEnd!, locale) })}</Text> : null}
        {(['fastBreaks', 'fastOk', 'fastSweet', 'fastLabel', 'fastSmall'] as const).map((k) => (
          <Text key={k} style={body}>
            • {t(`diabetes.${k}`)}
          </Text>
        ))}
        <View style={{ borderStartWidth: 4, borderStartColor: c.danger, paddingStart: 10, gap: 6 }}>
          <Text style={[body, { fontWeight: '600' }]}>{t('diabetes.fastWho')}</Text>
          <Text style={[body, { fontWeight: '600' }]}>{t('diabetes.fastBreakIt')}</Text>
        </View>
      </Card>

      {/* 7. Swaps */}
      <Card testID="diabetes-swaps">
        <H level={3}>{t('diabetes.swapsTitle')}</H>
        {(['swap1', 'swap2', 'swap3', 'swap4', 'swap5', 'swap6'] as const).map((k) => (
          <Text key={k} style={body}>
            • {t(`diabetes.${k}`)}
          </Text>
        ))}
        <GlassButton title={t('diabetes.moreFood')} variant="glass" icon="leaf.fill" onPress={() => router.push('/tools/sugar-foods' as never)} testID="diabetes-more-food" />
      </Card>

      {/* 8. Checkups */}
      <ChecksCard list={data?.checkups ?? checkups({ labs: [], procedures: [], vaccines: [], today: todayLocal() })} locale={locale} />

      <NextSteps id="diabetes" />
    </Screen>
  );
}

/** A time of day, 30 minutes a tap. */
function TimeStepper({ label, mins, locale, onChange }: { label: string; mins: number; locale: string; onChange: (m: number) => void }) {
  const c = useTheme();
  const t = useT();
  const btn = (sign: string, d: number) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t(d > 0 ? 'diabetes.later' : 'diabetes.earlier', { label })}
      onPress={() => onChange((mins + d + 1440) % 1440)}
      style={({ pressed }) => ({ width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: c.line, alignItems: 'center', justifyContent: 'center', backgroundColor: c.surface, opacity: pressed ? 0.7 : 1 })}>
      <Text style={{ color: c.accent, fontSize: 20, fontWeight: '700' }}>{sign}</Text>
    </Pressable>
  );
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
      <Text style={{ color: c.text, fontSize: 15.5, fontWeight: '600', minWidth: 110 }}>{label}</Text>
      {btn('−', -30)}
      <Text accessibilityLabel={`${label}: ${clock(hhmm(mins), locale)}`} style={{ color: c.text, fontSize: 20, fontWeight: '800', minWidth: 96, textAlign: 'center' }}>
        {clock(hhmm(mins), locale)}
      </Text>
      {btn('+', 30)}
    </View>
  );
}

function TodayCard({ data, readings, locale }: { data: DiabetesData | null; readings: Reading[]; locale: string }) {
  const c = useTheme();
  const t = useT();
  const plan = data?.plan ?? null;
  const day = carbsToday(data?.facts ?? [], todayLocal(), plan);
  const win = windowNow(plan, new Date());
  const last = readings.find((r) => r.kind === 'glucose' && r.mgdl);
  const pct = day.goal ? Math.min(100, Math.round((day.eaten / Math.max(1, day.goal)) * 100)) : 0;
  const over = day.left != null && day.left < 0;
  const body = { color: c.text, fontSize: 15.5, lineHeight: 22 } as const;
  return (
    <Card testID="diabetes-today">
      <H level={3}>{t('diabetes.todayTitle')}</H>
      <Text style={[body, { fontWeight: '700' }]}>{day.goal != null ? t('diabetes.eaten', { eaten: day.eaten, goal: day.goal }) : t('diabetes.eatenNoGoal', { eaten: day.eaten })}</Text>
      {day.goal != null ? (
        <View
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel={t('diabetes.barA11y', { eaten: day.eaten, goal: day.goal })}
          accessibilityValue={{ min: 0, max: day.goal, now: Math.min(day.eaten, day.goal) }}
          style={{ height: 14, borderRadius: 7, backgroundColor: c.backgroundSelected, overflow: 'hidden' }}>
          <View style={{ width: `${pct}%`, height: '100%', backgroundColor: over ? c.danger : c.primary }} />
        </View>
      ) : null}
      {day.left != null ? <Text style={[body, { fontWeight: '600', color: over ? c.danger : c.text }]}>{over ? `⚠️ ${t('diabetes.over', { n: -day.left })}` : t('diabetes.left', { n: day.left })}</Text> : null}
      <Muted>{day.meals ? t('diabetes.mealsN', { n: day.meals }) : t('diabetes.noneYet')}</Muted>
      {win ? <Text style={body}>{t(win.inside ? 'diabetes.windowIn' : 'diabetes.windowOut', { time: clock(win.next, locale) })}</Text> : null}
      <Text style={body}>
        {last
          ? t('diabetes.lastSugar', { value: Math.round(last.mgdl!), when: new Date(last.t).toLocaleString(locale, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) })
          : t('diabetes.noSugar')}
      </Text>
      <GlassButton title={t('diabetes.snap')} icon="camera.fill" onPress={() => router.push('/tools/snap?food=1' as never)} testID="diabetes-snap" />
    </Card>
  );
}

function weekdayName(weekday: number, locale: string) {
  // 2023-01-01 was a Sunday (weekday 1).
  return new Date(2023, 0, weekday).toLocaleDateString(locale, { weekday: 'long' });
}

function MedsCard({
  dmeds,
  reminders,
  doses,
  tookId,
  locale,
  onReminders,
  onDose,
}: {
  dmeds: DiabetesMedRow[];
  reminders: Reminder[];
  doses: Dose[];
  tookId?: string;
  locale: string;
  onReminders: (r: Reminder[]) => void;
  onDose: (d: Dose) => void;
}) {
  const c = useTheme();
  const t = useT();
  const [editing, setEditing] = useState<{ id: string; weekly: boolean; weekday: number; mins: number } | null>(null);
  const [said, setSaid] = useState<{ id: string; text: string; bad?: boolean } | null>(null);
  const today = todayLocal();
  const mineFor = (m: DiabetesMedRow) => reminders.filter((r) => r.ref === `med:${m.id}`);
  const fold = (s: string) => s.trim().toLowerCase();
  const dosesOf = (m: DiabetesMedRow) => doses.filter((d) => fold(d.med) === fold(m.name));

  const saveReminder = async (m: DiabetesMedRow) => {
    if (!editing) return;
    if (!(await askPermission())) return setSaid({ id: m.id, text: t('diabetes.remindOff'), bad: true });
    const w = reminderWords(t);
    const list = await addReminder({ title: w.title, body: w.body, ref: `med:${m.id}`, url: REMIND_ROUTE(m.id), repeat: editing.weekly ? 'weekly' : 'daily', hour: Math.floor(editing.mins / 60), minute: editing.mins % 60, ...(editing.weekly ? { weekday: editing.weekday } : {}) });
    onReminders(list);
    setEditing(null);
    setSaid({ id: m.id, text: t('diabetes.remindSaved') });
    success();
  };
  const took = async (m: DiabetesMedRow) => {
    try {
      const list = await logDose(m.name, 'tap');
      const now = list[list.length - 1]?.t ?? new Date().getTime();
      onDose({ t: now, med: m.name, how: 'tap' });
      setSaid({ id: m.id, text: t('diabetes.tookSaved', { med: m.name, time: new Date(now).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' }) }) });
      success();
    } catch (e: any) {
      setSaid({ id: m.id, text: t('diabetes.tookFail', { why: e?.message ?? String(e) }), bad: true });
    }
  };
  const when = (r: Reminder) => {
    const time = new Date(2000, 0, 1, r.hour, r.minute).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
    return r.repeat === 'weekly' ? t('diabetes.remindEveryWeek', { day: weekdayName(r.weekday ?? 2, locale), time }) : t('diabetes.remindEveryDay', { time });
  };
  const body = { color: c.text, fontSize: 15.5, lineHeight: 22 } as const;

  return (
    <Card testID="diabetes-meds">
      <H level={3}>{t('diabetes.medsTitle')}</H>
      {!dmeds.length ? <Muted>{t('diabetes.noMeds')}</Muted> : null}
      {dmeds.map((m) => {
        const mine = mineFor(m);
        const todayDose = dosesOf(m).filter((d) => ymd(d.t) === today).sort((a, b) => b.t - a.t)[0];
        const weekly = mine.find((r) => r.repeat === 'weekly');
        const missed = m.weekly && weekly && weeklyMissed({ weekday: weekly.weekday ?? 2, hour: weekly.hour, minute: weekly.minute }, dosesOf(m), new Date());
        const asked = tookId === m.id && !todayDose;
        return (
          <View key={m.id} testID={`diabetes-med-${m.id}`} style={{ gap: 8, paddingTop: 10, borderTopWidth: 1, borderTopColor: c.line }}>
            <Text style={[body, { fontWeight: '700' }]}>{m.name}</Text>
            <Muted>{t(m.weekly ? 'diabetes.weeklyTag' : 'diabetes.dailyTag')}</Muted>
            {asked ? <Text style={[body, { fontWeight: '700' }]}>{t('diabetes.tookAsk', { med: m.name })}</Text> : null}
            {mine.map((r) => (
              <View key={r.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <Text style={[body, { flex: 1 }]}>🔔 {t('diabetes.remindHas', { when: when(r) })}</Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${t('diabetes.remindRemove')}: ${when(r)}`}
                  hitSlop={8}
                  onPress={async () => onReminders(await removeReminder(r.id))}
                  style={{ minHeight: 44, justifyContent: 'center' }}>
                  <Text style={{ color: c.danger, fontWeight: '700' }}>{t('diabetes.remindRemove')}</Text>
                </Pressable>
              </View>
            ))}
            {missed ? <Text style={[body, { fontWeight: '600' }]} testID={`diabetes-missed-${m.id}`}>{t('diabetes.missed')}</Text> : null}
            {todayDose ? <Text style={[body, { fontWeight: '600' }]}>✓ {t('diabetes.tookToday', { time: new Date(todayDose.t).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' }) })}</Text> : null}
            {editing?.id === m.id ? (
              <View style={{ gap: 10 }} testID={`diabetes-remind-edit-${m.id}`}>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  <Chip label={t('diabetes.remindDaily')} selected={!editing.weekly} onPress={() => setEditing({ ...editing, weekly: false })} />
                  <Chip label={t('diabetes.remindWeekly')} selected={editing.weekly} onPress={() => setEditing({ ...editing, weekly: true })} />
                </View>
                {editing.weekly ? (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }} accessibilityLabel={t('diabetes.remindDay')}>
                    {[1, 2, 3, 4, 5, 6, 7].map((d) => (
                      <Chip key={d} label={weekdayName(d, locale)} selected={editing.weekday === d} onPress={() => setEditing({ ...editing, weekday: d })} />
                    ))}
                  </View>
                ) : null}
                <TimeStepper label={t('diabetes.remindTime')} mins={editing.mins} locale={locale} onChange={(mins) => setEditing({ ...editing, mins })} />
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                  <GlassButton title={t('diabetes.remindSave')} icon="bell" onPress={() => saveReminder(m)} testID={`diabetes-remind-save-${m.id}`} />
                  <GlassButton title={t('diabetes.remindCancel')} variant="glass" onPress={() => setEditing(null)} />
                </View>
              </View>
            ) : (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                <GlassButton title={t('diabetes.took')} icon="checkmark.circle.fill" variant={asked ? 'primary' : 'glass'} onPress={() => took(m)} testID={`diabetes-took-${m.id}`} />
                {remindersSupported ? (
                  <GlassButton
                    title={t('diabetes.remind')}
                    icon="bell"
                    variant="glass"
                    onPress={() => setEditing({ id: m.id, weekly: m.weekly, weekday: new Date().getDay() + 1, mins: 9 * 60 })}
                    testID={`diabetes-remind-${m.id}`}
                  />
                ) : null}
              </View>
            )}
            {!remindersSupported ? <Muted>{t('diabetes.remindWeb')}</Muted> : null}
            {said?.id === m.id ? (
              <Text accessibilityLiveRegion="polite" style={{ color: said.bad ? c.danger : c.text, fontSize: 15, fontWeight: '600' }}>
                {said.text}
              </Text>
            ) : null}
          </View>
        );
      })}
      <Pressable accessibilityRole="link" hitSlop={8} onPress={() => router.push('/you/meds' as never)} style={{ minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' }} testID="diabetes-add-med">
        <Text style={{ color: c.link, fontSize: 15.5, fontWeight: '600' }}>+ {t('diabetes.addMed')}</Text>
      </Pressable>
    </Card>
  );
}

function NumbersCard({ data, readings, locale }: { data: DiabetesData | null; readings: Reading[]; locale: string }) {
  const c = useTheme();
  const t = useT();
  const a1c = data?.a1c ?? null;
  const latest = a1c?.latest;
  const sugars = readings.filter((r) => r.kind === 'glucose' && r.mgdl).slice(0, 5);
  const tir = useMemo(() => timeInRange(readings, new Date().getTime()), [readings]);
  const date = (d: string) => new Date(`${d.slice(0, 10)}T12:00:00`).toLocaleDateString(locale, { month: 'short', day: 'numeric', year: 'numeric' });
  const body = { color: c.text, fontSize: 15.5, lineHeight: 22 } as const;
  return (
    <Card testID="diabetes-numbers">
      <H level={3}>{t('diabetes.numbersTitle')}</H>
      <Text style={[body, { fontWeight: '700' }]}>{latest?.value != null && latest.date ? t('diabetes.a1cLatest', { value: latest.value, date: date(latest.date) }) : t('diabetes.a1cNone')}</Text>
      {a1c ? <TrendChart s={a1c} testID="diabetes-a1c-chart" /> : null}
      <Muted>{t('diabetes.a1cGoal')}</Muted>
      {sugars.length ? (
        <View style={{ gap: 4 }}>
          <Text style={[body, { fontWeight: '700' }]}>{t('diabetes.recentTitle')}</Text>
          {sugars.map((r) => (
            <Text key={r.t} style={body}>
              • {Math.round(r.mgdl!)} mg/dL, {new Date(r.t).toLocaleString(locale, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
              {r.mgdl! < 70 ? ' ⬇️' : r.mgdl! > 180 ? ' ⬆️' : ''}
            </Text>
          ))}
        </View>
      ) : null}
      <Text style={[body, { fontWeight: '700' }]}>{t('diabetes.tirTitle')}</Text>
      {tir ? (
        <View style={{ gap: 6 }} testID="diabetes-tir">
          <View
            accessible
            accessibilityLabel={`${t('diabetes.tirIn', { pct: tir.inRange })}. ${t('diabetes.tirLow', { pct: tir.low })}. ${t('diabetes.tirHigh', { pct: tir.high })}.`}
            style={{ flexDirection: 'row', height: 16, borderRadius: 8, overflow: 'hidden', backgroundColor: c.backgroundSelected }}>
            <View style={{ width: `${tir.low}%`, backgroundColor: c.danger }} />
            <View style={{ width: `${tir.inRange}%`, backgroundColor: c.strong }} />
            <View style={{ width: `${tir.high}%`, backgroundColor: c.accent }} />
          </View>
          <Text style={body}>✓ {t('diabetes.tirIn', { pct: tir.inRange })}</Text>
          <Text style={body}>⬇️ {t('diabetes.tirLow', { pct: tir.low })}</Text>
          <Text style={body}>⬆️ {t('diabetes.tirHigh', { pct: tir.high })}</Text>
          <Muted>{t('diabetes.tirNote', { n: tir.n })}</Muted>
        </View>
      ) : (
        <Muted>{t('diabetes.tirNeed')}</Muted>
      )}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        <GlassButton title={t('diabetes.addSugar')} icon="plus.circle" variant="glass" onPress={() => router.push('/tools/meter' as never)} testID="diabetes-add-sugar" />
        <GlassButton title={t('diabetes.getA1c')} icon="drop.fill" variant="glass" onPress={() => router.push('/tools/lab-tests?test=a1c' as never)} testID="diabetes-get-a1c" />
      </View>
    </Card>
  );
}

const URG_ICON: Record<DiabetesSign['urgency'], string> = { '911': '🚨', now: '🚨', today: '⚠️', week: '📞', visit: '📝' };

function SignsCard({ lang }: { lang: SignLang }) {
  const c = useTheme();
  const t = useT();
  const [open, setOpen] = useState<string | null>(null);
  const body = { color: c.text, fontSize: 15.5, lineHeight: 22 } as const;
  const call911 = () => Linking.openURL('tel:911').catch(() => {});
  return (
    <Card testID="diabetes-signs">
      <H level={3}>{t('diabetes.signsTitle')}</H>
      <Muted>{t('diabetes.signsHelp')}</Muted>
      {DIABETES_SIGNS.map((s) => {
        const w = s.words[lang];
        const shown = open === s.id;
        const urg = t(`diabetes.urg_${s.urgency}` as MessageKey);
        return (
          <View key={s.id} style={{ borderTopWidth: 1, borderTopColor: c.line, paddingTop: 8, gap: 8 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: shown }}
              accessibilityLabel={`${w.title}. ${urg}`}
              accessibilityHint={t(shown ? 'diabetes.closeSign' : 'diabetes.openSign')}
              onPress={() => setOpen(shown ? null : s.id)}
              style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 10 }}
              testID={`diabetes-sign-${s.id}`}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[body, { fontWeight: '700' }]}>{w.title}</Text>
                <Text style={{ color: s.urgency === '911' || s.urgency === 'now' ? c.danger : c.textSecondary, fontSize: 14, fontWeight: '700' }}>
                  {URG_ICON[s.urgency]} {urg}
                </Text>
              </View>
              <Text style={{ color: c.textSecondary, fontSize: 18 }} importantForAccessibility="no">
                {shown ? '▾' : '▸'}
              </Text>
            </Pressable>
            {shown ? (
              <View style={{ gap: 8 }} testID={`diabetes-sign-card-${s.id}`}>
                <Text style={[body, { fontWeight: '700' }]}>{t('diabetes.meansLabel')}</Text>
                <Text style={body}>{w.means}</Text>
                <Text style={[body, { fontWeight: '700' }]}>{t('diabetes.todoLabel')}</Text>
                <Text style={body}>{w.todo}</Text>
                {w.alarm ? (
                  <View accessibilityRole="alert" style={{ borderStartWidth: 4, borderStartColor: c.danger, paddingStart: 10, gap: 4 }}>
                    <Text style={[body, { fontWeight: '700' }]}>🚨 {t('diabetes.alarmLabel')}</Text>
                    <Text style={body}>{w.alarm}</Text>
                  </View>
                ) : null}
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                  {s.urgency === '911' || w.alarm ? <GlassButton title={t('safety.call911')} icon="phone.fill" variant="danger" onPress={call911} testID={`diabetes-911-${s.id}`} /> : null}
                  {s.urgency === 'today' ? <GlassButton title={t('diabetes.findCare')} icon="mappin.and.ellipse" variant="glass" onPress={() => router.push('/tools/triage' as never)} /> : null}
                  {s.urgency === 'week' || s.urgency === 'today' || s.urgency === 'now' ? <GlassButton title={t('diabetes.talkDoctor')} icon="stethoscope" variant="glass" onPress={() => router.push('/need/doctor' as never)} /> : null}
                  {s.urgency === 'visit' || s.urgency === 'week' ? <GlassButton title={t('diabetes.prepVisit')} icon="checklist" variant="glass" onPress={() => router.push('/tools/visit-prep' as never)} /> : null}
                </View>
                <Muted>{t('diabetes.notDiagnosis')}</Muted>
              </View>
            ) : null}
          </View>
        );
      })}
    </Card>
  );
}

function ChecksCard({ list, locale }: { list: Checkup[]; locale: string }) {
  const c = useTheme();
  const t = useT();
  const date = (d: string) => new Date(`${d.slice(0, 10)}T12:00:00`).toLocaleDateString(locale, { month: 'short', day: 'numeric', year: 'numeric' });
  const body = { color: c.text, fontSize: 15.5, lineHeight: 22 } as const;
  return (
    <Card testID="diabetes-checks">
      <H level={3}>{t('diabetes.checksTitle')}</H>
      {list.map((x) => (
        <View key={x.id} style={{ borderTopWidth: 1, borderTopColor: c.line, paddingTop: 8, gap: 2 }} testID={`diabetes-check-${x.id}`}>
          <Text style={[body, { fontWeight: '700' }]}>{t(`diabetes.c_${x.id}` as MessageKey)}</Text>
          <Muted>{t(`diabetes.c_${x.id}Every` as MessageKey)}</Muted>
          <Text style={[body, { fontWeight: '600' }]}>
            {x.status === 'done' ? `✓ ${t('diabetes.stDone', { date: date(x.last!) })}` : x.status === 'due' ? `• ${t('diabetes.stDue', { date: date(x.last!) })}` : `• ${t('diabetes.stNone')}`}
          </Text>
          {x.status !== 'done' ? (
            <Pressable accessibilityRole="link" hitSlop={8} onPress={() => router.push(x.route as never)} style={{ minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' }} testID={`diabetes-check-go-${x.id}`}>
              <Text style={{ color: c.link, fontSize: 15, fontWeight: '600' }}>{t(x.promise === 'labs' ? 'diabetes.labsBtn' : x.route === '/tools/prevention' ? 'diabetes.shotsBtn' : 'diabetes.doctorBtn')}</Text>
            </Pressable>
          ) : null}
        </View>
      ))}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        <GlassButton title={t('diabetes.labsBtn')} icon="drop.fill" onPress={() => router.push('/need/labs' as never)} testID="diabetes-labs" />
        <GlassButton title={t('diabetes.doctorBtn')} icon="stethoscope" variant="glass" onPress={() => router.push('/need/doctor' as never)} testID="diabetes-doctor" />
        <GlassButton title={t('diabetes.shotsBtn')} icon="cross.vial" variant="glass" onPress={() => router.push('/tools/prevention' as never)} />
      </View>
      <Muted>{t('diabetes.checksNote')}</Muted>
    </Card>
  );
}

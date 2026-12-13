/**
 * <AddToCalendar/>: puts a visit, lab test, follow-up or refill date on the phone's calendar, in the
 * calendar the person picks, with an alert 1 hour before. Asks for calendar access the first time
 * it is tapped; if access is off, says how to turn it on and offers to open Settings.
 * Hidden on the web (no phone calendar there).
 *
 * Props (all optional except where noted):
 *   kind       'video' | 'visit' | 'lab' | 'followup' | 'refill' | 'meds'   (default 'visit')
 *              'meds' does not make an event: it links to the in-app medicine reminders.
 *   title      Event title. Default from kind ("Video visit", "Lab test", "Refill {med}").
 *   med        Medicine name, used in the default refill title and notes.
 *   start      Date or ms timestamp. Without it, the sheet asks for the day and time.
 *   end        Date or ms. Default: 1 hour after start (30 minutes for labs and due dates).
 *   pickTime   Show the day/time picker even when `start` is given (it starts there).
 *   notes      Event notes. Default: short "what to bring" words for the kind.
 *   location   Address, for in-person visits and labs.
 *   label      Button text. Default "Add to my calendar".
 *   variant    'button' (glass button, default) or 'link' (small text link, e.g. on the dark Home scene).
 *   color      Text color for variant 'link'.
 *   onAdded    (eventId) => void, after the event is saved.
 *
 * Examples:
 *   <AddToCalendar kind="video" label={t('share.calAddVisit')} pickTime />
 *   <AddToCalendar kind="refill" med="Metformin" start={runOutDate} />
 *   <AddToCalendar kind="lab" title="Blood test at Quest" start={when} location="123 Main St" />
 *   <AddToCalendar title="Follow-up with Dr. Ruiz" kind="followup" start={due} />
 */
import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { GlassButton } from '@/components/glass';
import { Chip } from '@/components/ui';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import {
  addEvent,
  calendarAccess,
  calendarWritable,
  defaultStart,
  deniedText,
  eventWords,
  openPhoneSettings,
  writableCalendars,
  type CalKind,
  type PhoneCalendar,
} from '@/lib/calendar';
import { announce, success, tick } from '@/lib/haptics';
import { useLang, type Lang } from '@/lib/i18n';
import { localeOf } from '@/lib/format';
import { back, fwd } from '@/lib/rtl';

export type AddToCalendarProps = {
  kind?: CalKind | 'meds';
  title?: string;
  med?: string;
  start?: Date | number;
  end?: Date | number;
  pickTime?: boolean;
  notes?: string;
  location?: string;
  label?: string;
  variant?: 'button' | 'link';
  color?: string;
  onAdded?: (eventId: string) => void;
  testID?: string;
};

const locale = (lang: Lang) => localeOf(lang);
const dayWord = (d: Date, lang: Lang) => d.toLocaleDateString(locale(lang), { weekday: 'short', month: 'short', day: 'numeric' });
const timeWord = (d: Date, lang: Lang) => d.toLocaleTimeString(locale(lang), { hour: 'numeric', minute: '2-digit' });

export function AddToCalendar(props: AddToCalendarProps) {
  const { kind = 'visit', label, variant = 'button', color, testID } = props;
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const [open, setOpen] = useState(false);
  const [cals, setCals] = useState<PhoneCalendar[]>([]);
  const [status, setStatus] = useState('');

  if (kind === 'meds') {
    return <Trigger variant={variant} color={color} title={label ?? t('share.calMed')} hint={t('share.calMedSub')} testID={testID} onPress={() => router.push('/tools/reminders' as never)} />;
  }
  if (!calendarWritable) return null;

  const start = async () => {
    tick();
    setStatus('');
    const access = await calendarAccess();
    if (access !== 'granted') {
      const msg = deniedText(lang);
      setStatus(msg);
      Alert.alert(t('share.calSheetTitle'), msg, [
        { text: t('share.cancel'), style: 'cancel' },
        { text: t('share.calOpenSettings'), onPress: openPhoneSettings },
      ]);
      return;
    }
    const list = await writableCalendars().catch(() => []);
    if (!list.length) {
      setStatus(t('share.calNone'));
      announce(t('share.calNone'));
      return;
    }
    setCals(list);
    setOpen(true);
  };

  return (
    <View style={{ gap: 6 }}>
      <Trigger variant={variant} color={color} title={label ?? t('share.calAdd')} hint={t('share.calHint')} testID={testID ?? 'add-to-calendar'} onPress={start} />
      {status ? (
        <Text accessibilityLiveRegion="polite" style={{ color: variant === 'link' && color ? color : c.textSecondary, fontSize: 14, lineHeight: 19 }}>
          {status}
        </Text>
      ) : null}
      {open ? (
        <CalendarSheet
          {...props}
          kind={kind}
          cals={cals}
          onClose={() => setOpen(false)}
          onDone={(id, msg) => {
            setOpen(false);
            setStatus(msg);
            announce(msg);
            props.onAdded?.(id);
          }}
        />
      ) : null}
    </View>
  );
}

function Trigger({ variant, color, title, hint, onPress, testID }: { variant: 'button' | 'link'; color?: string; title: string; hint: string; onPress: () => void; testID?: string }) {
  const c = useTheme();
  if (variant === 'link') {
    return (
      <Pressable testID={testID} accessibilityRole="button" accessibilityHint={hint} hitSlop={8} onPress={onPress} style={({ pressed }) => ({ minHeight: 44, justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}>
        <Text style={{ color: color ?? c.link, fontSize: 15, fontWeight: '700' }}>＋ {title}</Text>
      </Pressable>
    );
  }
  return <GlassButton testID={testID} title={title} icon="calendar.badge.plus" variant="glass" onPress={onPress} />;
}

/* ------------------------------- the sheet ------------------------------- */

function CalendarSheet({ kind, title, med, start, end, pickTime, notes, location, cals, onClose, onDone }: AddToCalendarProps & { kind: CalKind; cals: PhoneCalendar[]; onClose: () => void; onDone: (id: string, msg: string) => void }) {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const insets = useSafeAreaInsets();
  const words = eventWords(kind, lang, med);
  const [when, setWhen] = useState(() => (start != null ? new Date(start) : defaultStart()));
  const [calId, setCalId] = useState(cals[0]?.id ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const asks = pickTime || start == null;
  const eventTitle = title || words.title;

  const save = async () => {
    if (!calId || busy) return;
    setBusy(true);
    setErr('');
    try {
      const shift = start != null && end != null ? new Date(end).getTime() - new Date(start).getTime() : undefined;
      const id = await addEvent(calId, { kind, title: eventTitle, start: when, end: shift != null && shift > 0 ? when.getTime() + shift : undefined, notes: notes ?? words.notes, location });
      success();
      onDone(id, t('share.calAdded'));
    } catch {
      setErr(t('share.calFailed'));
      announce(t('share.calFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: c.background }}>
        <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: insets.bottom + 24, gap: 16 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Text accessibilityRole="header" style={[Type.title2, { color: c.text, flex: 1 }]}>
              {t('share.calSheetTitle')}
            </Text>
            <Pressable accessibilityRole="button" onPress={onClose} hitSlop={8} style={{ minHeight: 44, justifyContent: 'center' }}>
              <Text style={{ color: c.link, fontSize: 17, fontWeight: '600' }}>{t('share.calClose')}</Text>
            </Pressable>
          </View>
          <View style={{ gap: 4, padding: 14, borderRadius: Radius.tile, backgroundColor: c.backgroundSelected }}>
            <Text style={[Type.headline, { color: c.text }]}>{eventTitle}</Text>
            <Text style={[Type.subheadline, { color: c.textSecondary }]}>
              {dayWord(when, lang)} · {timeWord(when, lang)}
            </Text>
            {location ? <Text style={[Type.subheadline, { color: c.textSecondary }]}>{location}</Text> : null}
          </View>

          {asks ? (
            <View style={{ gap: 10 }}>
              <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
                {t('share.calWhen')}
              </Text>
              <Stepper
                label={t('share.calDay')}
                value={dayWord(when, lang)}
                less={t('share.calEarlierDay')}
                more={t('share.calLaterDay')}
                onStep={(n) => setWhen((d) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes()))}
                canLess={startOfDay(when) > startOfDay(new Date())}
              />
              <Stepper
                label={t('share.calTime')}
                value={timeWord(when, lang)}
                less={t('share.calEarlierTime')}
                more={t('share.calLaterTime')}
                onStep={(n) => setWhen((d) => new Date(d.getTime() + n * 15 * 60_000))}
                canLess
              />
            </View>
          ) : null}

          <View style={{ gap: 8 }}>
            <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
              {t('share.calWhich')}
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {cals.map((cal) => (
                <Chip key={cal.id} label={cal.source && cal.source !== cal.title ? `${cal.title} (${cal.source})` : cal.title} selected={calId === cal.id} onPress={() => setCalId(cal.id)} />
              ))}
            </View>
            <Text style={[Type.footnote, { color: c.textSecondary }]}>{t('share.calGoogle')}</Text>
          </View>

          <GlassButton testID="calendar-save" title={t('share.calSave')} size="lg" loading={busy} disabled={!calId || busy} onPress={save} />
          {err ? (
            <Text accessibilityLiveRegion="assertive" style={[Type.callout, { color: c.danger }]}>
              {err}
            </Text>
          ) : null}
        </ScrollView>
      </View>
    </Modal>
  );
}

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** "‹ Mon, Dec 15 ›": big buttons, and one adjustable control for VoiceOver (swipe up/down). */
function Stepper({ label, value, less, more, onStep, canLess }: { label: string; value: string; less: string; more: string; onStep: (n: number) => void; canLess: boolean }) {
  const c = useTheme();
  const step = (n: number) => {
    if (n < 0 && !canLess) return;
    tick();
    onStep(n);
  };
  const btn = (n: number, a11y: string, glyph: string, disabled?: boolean) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={a11y}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={() => step(n)}
      style={({ pressed }) => ({ width: 52, minHeight: 52, borderRadius: Radius.control, alignItems: 'center', justifyContent: 'center', backgroundColor: c.backgroundSelected, opacity: disabled ? 0.35 : pressed ? 0.7 : 1 })}>
      <Text style={{ color: c.text, fontSize: 24, fontWeight: '700' }}>{glyph}</Text>
    </Pressable>
  );
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      {btn(-1, less, back(), !canLess)}
      <View
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={label}
        accessibilityValue={{ text: value }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(e) => step(e.nativeEvent.actionName === 'increment' ? 1 : -1)}
        style={{ flex: 1, gap: 2, alignItems: 'center' }}>
        <Text style={[Type.footnote, { color: c.textSecondary }]}>{label}</Text>
        <Text style={[Type.headline, { color: c.text, textAlign: 'center' }]}>{value}</Text>
      </View>
      {btn(1, more, fwd())}
    </View>
  );
}

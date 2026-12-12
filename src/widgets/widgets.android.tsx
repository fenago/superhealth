import { Button, Column, Row, Text } from '@expo/ui/jetpack-compose';
import { background, cornerRadius, fillMaxSize, paddingAll } from '@expo/ui/jetpack-compose/modifiers';
import * as Notifications from 'expo-notifications';
import { createWidget, type WidgetEnvironment } from 'expo-widgets';

import { EMPTY_EMERGENCY, EMPTY_TODAY, type EmergencyProps, type TodayProps, type WalkProps } from './types';

// Widget functions run in their own runtime: everything they use must be declared inside them.
// { $type: 'openURL' } is the widget runtime's tap-to-open modifier on Android.

const TodayLayout = (p: TodayProps, env: WidgetEnvironment) => {
  'widget';
  const dark = env.colorScheme === 'dark';
  const ink = dark ? '#F0F6FC' : '#0D1117';
  const soft = dark ? '#9BA7B4' : '#57606A';
  const accent = dark ? '#8F87FF' : '#544AE9';
  const commas = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const open = { $type: 'openURL', url: 'superhealth://' };
  return (
    <Column modifiers={[fillMaxSize(), background(dark ? '#161B22' : '#FFFFFF'), cornerRadius(20), paddingAll(14), open]}>
      <Text color={accent} style={{ fontSize: 12, fontWeight: '700' }}>Super Health</Text>
      <Row>
        <Text color={ink} style={{ fontSize: 26, fontWeight: '700' }}>{p.steps < 0 ? '—' : commas(p.steps)}</Text>
        <Text color={soft} style={{ fontSize: 12 }}>{`  steps · goal ${commas(p.goal)}`}</Text>
      </Row>
      {p.reminder ? <Text color={ink} style={{ fontSize: 13 }}>{`Next: ${p.reminder}`}</Text> : null}
      {p.refill ? <Text color={ink} style={{ fontSize: 13 }}>{p.refill}</Text> : null}
      {p.streak > 0 ? <Text color={soft} style={{ fontSize: 12 }}>{`${p.streak}-day streak`}</Text> : null}
      {p.medsTotal > 0 ? (
        <Button
          {...({ target: 'took-pills' } as object)}
          onClick={(() => ({ ...p, medsTaken: Math.min(p.medsTotal, p.medsTaken + 1) })) as () => void}>
          <Text>{p.medsTaken >= p.medsTotal ? 'Pills done ✓' : `Took pills ${p.medsTaken}/${p.medsTotal}`}</Text>
        </Button>
      ) : null}
    </Column>
  );
};

const EmergencyLayout = (p: EmergencyProps, env: WidgetEnvironment) => {
  'widget';
  const dark = env.colorScheme === 'dark';
  const ink = dark ? '#F0F6FC' : '#0D1117';
  const empty = !p.contact && !p.allergies && !p.meds;
  const open = { $type: 'openURL', url: 'superhealth://tools/emergency' };
  return (
    <Column modifiers={[fillMaxSize(), background(dark ? '#2A0F0D' : '#FDECEA'), cornerRadius(20), paddingAll(12), open]}>
      <Text color="#B42318" style={{ fontSize: 13, fontWeight: '700' }}>Emergency card</Text>
      {empty ? <Text color={ink} style={{ fontSize: 13 }}>Tap to set up your medicines, allergies and contact.</Text> : null}
      {p.name ? <Text color={ink} style={{ fontSize: 14, fontWeight: '600' }}>{p.name}</Text> : null}
      {!empty ? <Text color={ink} style={{ fontSize: 12 }}>{`Call: ${p.contact || '—'}`}</Text> : null}
      {!empty ? <Text color={ink} style={{ fontSize: 12 }}>{`Allergies: ${p.allergies || 'none known'}`}</Text> : null}
      {p.meds ? <Text color={ink} style={{ fontSize: 12 }}>{`Meds: ${p.meds}`}</Text> : null}
    </Column>
  );
};

const Today = createWidget<TodayProps>('TodayWidget', TodayLayout, EMPTY_TODAY);
const Emergency = createWidget<EmergencyProps>('EmergencyWidget', EmergencyLayout, EMPTY_EMERGENCY);

export const widgetsSupported = true;

/** Android has no widget timeline to read back; the app keeps its own count. */
export async function widgetPillsTaken(_day: string): Promise<number | null> {
  return null;
}

export function syncToday(p: TodayProps) {
  try {
    Today.updateSnapshot(p);
  } catch {}
}

export function syncEmergency(p: EmergencyProps) {
  try {
    Emergency.updateSnapshot(p);
  } catch {}
}

// Android has no Live Activities: a pinned notification shows the walk test instead.
const WALK_ID = 'walk-test-live';
export function startWalk(p: WalkProps) {
  updateWalk(p);
}
export function updateWalk(p: WalkProps) {
  const left = Math.max(0, Math.round((p.endsAt - Date.now()) / 1000));
  Notifications.scheduleNotificationAsync({
    identifier: WALK_ID,
    content: { title: p.label, body: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')} left · ${p.steps} steps`, sticky: true, autoDismiss: false, sound: false },
    trigger: null,
  }).catch(() => {});
}
export async function endWalk() {
  await Notifications.dismissNotificationAsync(WALK_ID).catch(() => {});
}

import { Button, HStack, ProgressView, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import { containerBackground, font, foregroundStyle, padding, widgetURL } from '@expo/ui/swift-ui/modifiers';
import { createLiveActivity, createWidget, type LiveActivity, type LiveActivityEnvironment, type WidgetEnvironment } from 'expo-widgets';

import { EMPTY_EMERGENCY, EMPTY_TODAY, type EmergencyProps, type TodayProps, type WalkProps } from './types';

// Widget functions run in their own runtime: everything they use must be declared inside them.

const TodayLayout = (p: TodayProps, env: WidgetEnvironment) => {
  'widget';
  const dark = env.colorScheme === 'dark';
  const bg = dark ? '#161B22' : '#FFFFFF';
  const ink = dark ? '#F0F6FC' : '#0D1117';
  const soft = dark ? '#9BA7B4' : '#57606A';
  const accent = dark ? '#8F87FF' : '#544AE9';
  const commas = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const stepsText = p.steps < 0 ? '—' : commas(p.steps);
  const pct = p.steps > 0 && p.goal > 0 ? Math.min(1, p.steps / p.goal) : 0;
  const pills =
    p.medsTotal > 0 ? (
      <Button
        target="took-pills"
        systemImage={p.medsTaken >= p.medsTotal ? 'checkmark.circle.fill' : 'pills.fill'}
        label={p.medsTaken >= p.medsTotal ? 'Pills done' : `Took pills ${p.medsTaken}/${p.medsTotal}`}
        onPress={() => ({ ...p, medsTaken: Math.min(p.medsTotal, p.medsTaken + 1) })}
      />
    ) : null;
  if (env.widgetFamily === 'systemSmall') {
    return (
      <VStack alignment="leading" spacing={4} modifiers={[containerBackground(bg, 'widget'), widgetURL('superhealth://')]}>
        <Text modifiers={[font({ size: 12, weight: 'semibold' }), foregroundStyle(accent)]}>Super Health</Text>
        <Text modifiers={[font({ size: 26, weight: 'bold' }), foregroundStyle(ink)]}>{stepsText}</Text>
        <Text modifiers={[font({ size: 12 }), foregroundStyle(soft)]}>{`steps · goal ${commas(p.goal)}`}</Text>
        <ProgressView value={pct} />
        <Spacer />
        {pills ?? <Text modifiers={[font({ size: 12 }), foregroundStyle(soft)]}>{p.streak > 0 ? `${p.streak}-day streak` : 'Tap to open'}</Text>}
      </VStack>
    );
  }
  return (
    <HStack spacing={14} modifiers={[containerBackground(bg, 'widget'), widgetURL('superhealth://')]}>
      <VStack alignment="leading" spacing={4}>
        <Text modifiers={[font({ size: 12, weight: 'semibold' }), foregroundStyle(accent)]}>Super Health</Text>
        <Text modifiers={[font({ size: 28, weight: 'bold' }), foregroundStyle(ink)]}>{stepsText}</Text>
        <Text modifiers={[font({ size: 12 }), foregroundStyle(soft)]}>{`steps · goal ${commas(p.goal)}`}</Text>
        <ProgressView value={pct} />
        {p.streak > 0 ? <Text modifiers={[font({ size: 12 }), foregroundStyle(soft)]}>{`${p.streak}-day streak`}</Text> : null}
      </VStack>
      <VStack alignment="leading" spacing={6}>
        {p.reminder ? <Text modifiers={[font({ size: 13 }), foregroundStyle(ink)]}>{`Next: ${p.reminder}`}</Text> : null}
        {p.refill ? <Text modifiers={[font({ size: 13 }), foregroundStyle(ink)]}>{p.refill}</Text> : null}
        {!p.reminder && !p.refill ? <Text modifiers={[font({ size: 13 }), foregroundStyle(soft)]}>Add medicines and reminders in the app.</Text> : null}
        <Spacer />
        {pills}
      </VStack>
    </HStack>
  );
};

const EmergencyLayout = (p: EmergencyProps, env: WidgetEnvironment) => {
  'widget';
  const empty = !p.contact && !p.allergies && !p.meds;
  if (env.widgetFamily === 'accessoryRectangular' || env.widgetFamily === 'accessoryInline') {
    return (
      <VStack alignment="leading" spacing={1} modifiers={[containerBackground('#00000000', 'widget'), widgetURL('superhealth://tools/emergency')]}>
        <Text modifiers={[font({ size: 13, weight: 'bold' })]}>{empty ? 'Emergency card' : `ICE ${p.contact}`}</Text>
        <Text modifiers={[font({ size: 12 })]}>{empty ? 'Set up in Super Health' : `Allergies: ${p.allergies || 'none known'}`}</Text>
        {p.meds ? <Text modifiers={[font({ size: 12 })]}>{`Meds: ${p.meds}`}</Text> : null}
      </VStack>
    );
  }
  const dark = env.colorScheme === 'dark';
  const ink = dark ? '#F0F6FC' : '#0D1117';
  return (
    <VStack alignment="leading" spacing={4} modifiers={[containerBackground(dark ? '#2A0F0D' : '#FDECEA', 'widget'), widgetURL('superhealth://tools/emergency')]}>
      <Text modifiers={[font({ size: 13, weight: 'bold' }), foregroundStyle('#B42318')]}>Emergency card</Text>
      {empty ? (
        <Text modifiers={[font({ size: 13 }), foregroundStyle(ink)]}>Tap to set up your medicines, allergies and contact.</Text>
      ) : (
        <VStack alignment="leading" spacing={3}>
          {p.name ? <Text modifiers={[font({ size: 14, weight: 'semibold' }), foregroundStyle(ink)]}>{p.name}</Text> : null}
          <Text modifiers={[font({ size: 12 }), foregroundStyle(ink)]}>{`Call: ${p.contact || '—'}`}</Text>
          <Text modifiers={[font({ size: 12 }), foregroundStyle(ink)]}>{`Allergies: ${p.allergies || 'none known'}`}</Text>
          {p.meds ? <Text modifiers={[font({ size: 12 }), foregroundStyle(ink)]}>{`Meds: ${p.meds}`}</Text> : null}
        </VStack>
      )}
    </VStack>
  );
};

const WalkLayout = (p: WalkProps, env: LiveActivityEnvironment) => {
  'widget';
  const accent = env.isLuminanceReduced ? '#FFFFFF' : '#61D8FE';
  const range = { lower: new Date(p.endsAt - 6 * 60_000), upper: new Date(p.endsAt) };
  return {
    banner: (
      <HStack spacing={12} modifiers={[padding({ all: 14 })]}>
        <VStack alignment="leading" spacing={2}>
          <Text modifiers={[font({ size: 13, weight: 'semibold' }), foregroundStyle(accent)]}>{p.label}</Text>
          <Text modifiers={[font({ size: 28, weight: 'bold' })]} timerInterval={range} countsDown />
        </VStack>
        <Spacer />
        <VStack alignment="trailing" spacing={2}>
          <Text modifiers={[font({ size: 20, weight: 'bold' })]}>{`${p.steps}`}</Text>
          <Text modifiers={[font({ size: 12 })]}>steps</Text>
        </VStack>
      </HStack>
    ),
    compactLeading: <Text modifiers={[foregroundStyle(accent)]}>Walk</Text>,
    compactTrailing: <Text timerInterval={range} countsDown />,
    minimal: <Text modifiers={[foregroundStyle(accent)]}>6m</Text>,
    expandedLeading: <Text modifiers={[font({ size: 13, weight: 'semibold' }), foregroundStyle(accent)]}>{p.label}</Text>,
    expandedTrailing: <Text modifiers={[font({ size: 16, weight: 'bold' })]}>{`${p.steps} steps`}</Text>,
    expandedBottom: <Text modifiers={[font({ size: 28, weight: 'bold' })]} timerInterval={range} countsDown />,
  };
};

const Today = createWidget<TodayProps>('TodayWidget', TodayLayout, EMPTY_TODAY);
const Emergency = createWidget<EmergencyProps>('EmergencyWidget', EmergencyLayout, EMPTY_EMERGENCY);
const Walk = createLiveActivity<WalkProps>('WalkActivity', WalkLayout);

export const widgetsSupported = true;

/** Pills checked off on the widget today (it can be tapped while the app is closed). */
export async function widgetPillsTaken(day: string): Promise<number | null> {
  try {
    const t = await Today.getTimeline();
    const last = t.at(-1)?.props as TodayProps | undefined;
    return last && last.day === day ? last.medsTaken : null;
  } catch {
    return null;
  }
}

export function syncToday(p: TodayProps) {
  try {
    // A second entry at midnight clears the pill count for the new day.
    const midnight = new Date();
    midnight.setHours(24, 0, 5, 0);
    Today.updateTimeline([
      { date: new Date(), props: p },
      { date: midnight, props: { ...p, medsTaken: 0, steps: 0, day: midnight.toISOString().slice(0, 10) } },
    ]);
  } catch {}
}

export function syncEmergency(p: EmergencyProps) {
  try {
    Emergency.updateSnapshot(p);
  } catch {}
}

let walk: LiveActivity<WalkProps> | null = null;
export function startWalk(p: WalkProps) {
  try {
    walk = Walk.start(p, 'superhealth://tools/walk-test');
  } catch {
    walk = null;
  }
}
export function updateWalk(p: WalkProps) {
  try {
    walk?.update(p);
  } catch {}
}
export async function endWalk(p?: WalkProps) {
  try {
    await walk?.end('default', p);
  } catch {}
  walk = null;
}

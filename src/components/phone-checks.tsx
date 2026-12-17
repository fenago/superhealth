import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';

import { useFmtDate } from '@/components/care-ui';
import { toolName, toolTagline } from '@/components/feature-ui';
import { GlassCard } from '@/components/glass';
import { useAgeSex } from '@/components/motion-check-ui';
import { numberInWords, rangeText } from '@/components/number-meaning';
import { LinkRow } from '@/components/you-ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { CAMERA_ESTIMATES } from '@/lib/camera-estimates';
import { dbAvailable } from '@/lib/db';
import { listChecks } from '@/lib/list-checks';
import { meaningKey, normFor, timeOf } from '@/lib/number-meaning';
import { onDataChanged } from '@/lib/repo/base';
import { getFeature } from '@/lib/features';
import { useLang } from '@/lib/i18n';

/**
 * "Check with your phone": every body measurement the phone's own sensors can take (camera + flash, depth,
 * motion sensors, microphone + speaker, touchscreen, vibration, barometer, GPS), in five groups that open on a
 * tap so the screen stays short. Each row shows the latest result from the person's record (every check saves
 * vitals rows the graph is built from); a check not done yet shows what it does.
 */
/** `vital`: the reading a check saves. `detail`: how it was taken, when another check saves the same reading. */
/** `also`: a second reading the same check can save instead. */
type Check = { id: string; route: string; vital?: string; also?: string; detail?: string };
type Saved = { name: string; source_detail?: string | null };
const isOf = (ck: Check, r: Saved) => !!ck.vital && (r.name === ck.vital || r.name === ck.also) && (!ck.detail || r.source_detail === ck.detail);
type Group = { key: string; checks: Check[] };

const GROUPS: Group[] = [
  {
    key: 'heart',
    checks: [
      { id: 'pulse', route: '/tools/pulse', vital: 'Heart rate', detail: 'camera' },
      { id: 'facepulse', route: '/tools/face-pulse', vital: 'Heart rate', detail: 'face_camera' },
      { id: 'scg', route: '/tools/scg', vital: 'Heart rate', detail: 'chest_motion' },
      { id: 'breathing', route: '/tools/breathing', vital: 'Breathing rate' },
      { id: 'lung', route: '/tools/lung', vital: 'Peak flow (phone estimate)' },
      { id: 'sleepbreath', route: '/tools/sleep-breathing', vital: 'Breathing pauses per hour (phone estimate)' },
      { id: 'night', route: '/tools/night', vital: 'Coughs overnight' },
    ],
  },
  {
    key: 'move',
    checks: [
      { id: 'gait', route: '/tools/gait', vital: 'Walking speed' },
      { id: 'sitstand', route: '/tools/sit-stand', vital: 'Chair stands in 30 s' },
      { id: 'tug', route: '/tools/tug', vital: 'Timed up and go' },
      { id: 'walktest', route: '/tools/walk-test', vital: '6-minute walk distance' },
      { id: 'steady', route: '/tools/steady', vital: 'Hand shake at rest', also: 'Hand shake, arm held out' },
      { id: 'range', route: '/tools/range', vital: 'Range: right shoulder' },
      { id: 'steps', route: '/tools/steps', vital: 'Steps' },
      { id: 'outdoors', route: '/tools/outdoors', vital: 'Life-space level' },
    ],
  },
  {
    key: 'senses',
    checks: [
      { id: 'hearing', route: '/tools/hearing', vital: 'Hearing check (right ear)' },
      { id: 'vision', route: '/tools/vision', vital: 'Vision grid marks (right eye)' },
      { id: 'colorvision', route: '/tools/color-vision', vital: 'Color vision' },
      { id: 'pupil', route: '/tools/pupil', vital: 'Pupil response' },
      { id: 'footfeel', route: '/tools/foot-feel', vital: 'Foot vibration feel (left)' },
      { id: 'voicecheck', route: '/tools/voice', vital: 'Voice: longest aah' },
    ],
  },
  {
    key: 'mind',
    checks: [
      { id: 'reaction', route: '/tools/reaction', vital: 'Reaction time' },
      { id: 'tapping', route: '/tools/tapping', vital: 'Finger taps in 10 s (right)' },
      { id: 'spiral', route: '/tools/spiral', vital: 'Spiral tremor score' },
      { id: 'thinking', route: '/tools/thinking', vital: 'Word recall' },
    ],
  },
  {
    key: 'skin',
    checks: [
      { id: 'skin', route: '/tools/skin', vital: 'Wound size' },
      { id: 'swelling', route: '/tools/swelling', vital: 'Ankle circumference' },
      ...(CAMERA_ESTIMATES ? [{ id: 'eyecolor', route: '/tools/eye-color', vital: 'Eye yellowness (camera estimate)' }] : []),
    ],
  },
];

type Latest = Record<string, { name: string; value_text: string; unit: string | null; context?: string | null; on: string | null }>;

/** "N of M done" for My Care's Your basics card: the checks turned on, and how many have a saved result (same rule as the groups below). */
export function phoneCheckProgress(rows: Saved[]): { done: number; total: number } {
  const checks = GROUPS.flatMap((g) => g.checks).filter((ck) => getFeature(ck.id));
  return { done: checks.filter((ck) => rows.some((r) => isOf(ck, r))).length, total: checks.length };
}

export function PhoneChecks({ personId }: { personId: string }) {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const fmt = useFmtDate();
  const who = useAgeSex();
  // "94 beats per minute (usual 60 to 100)": never a bare number.
  const words = (l: Latest[string]) => {
    const n = normFor(meaningKey(l.name) ?? '', who, l.context);
    return `${numberInWords(l, t)}${n ? ` (${t('numbers.short', { range: rangeText(n, t) })})` : ''}`;
  };
  const [latest, setLatest] = useState<Latest>({});
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    if (!dbAvailable) return;
    let live = true;
    const load = () => import('@/lib/repo')
      .then(async (repo) => [...(await repo.vitals.list(personId)), ...(await listChecks(personId))])
      .then((rows) => {
        const out: Latest = {};
        for (const ck of GROUPS.flatMap((g) => g.checks)) {
          if (!ck.vital) continue;
          const r = rows
            .filter((v) => isOf(ck, v))
            .sort((a, b) => timeOf(b as never) - timeOf(a as never))[0];
          if (r) out[ck.id] = { name: r.name, value_text: r.value_text, unit: r.unit, context: r.context, on: r.measured_on };
        }
        if (live) setLatest(out);
      })
      .catch(() => {});
    load();
    // A check just done shows here the moment they come back.
    const off = onDataChanged(load);
    return () => {
      live = false;
      off();
    };
  }, [personId]);

  const healthKey: MessageKey = Platform.OS === 'android' ? 'care.pcHealthAndroid' : 'care.pcHealthIos';
  return (
    <GlassCard gap={2} padding={14} testID="phone-checks">
      <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>
        {t('care.pcTitle')}
      </Text>
      <Text style={[Type.footnote, { color: c.textSecondary, marginBottom: 4 }]}>{t('care.pcSub')}</Text>
      {GROUPS.map((g, gi) => {
        const checks = g.checks.filter((ck) => getFeature(ck.id));
        const done = checks.filter((ck) => latest[ck.id]).length;
        const isOpen = open === g.key;
        const title = t(`care.pcG_${g.key}` as MessageKey);
        const sub = done ? t('care.pcGroupDone', { done, n: checks.length }) : t('care.pcGroupN', { n: checks.length });
        return (
          <View key={g.key}>
            <Pressable
              testID={`pc-group-${g.key}`}
              accessibilityRole="button"
              accessibilityState={{ expanded: isOpen }}
              accessibilityLabel={`${title}, ${sub}`}
              onPress={() => setOpen(isOpen ? null : g.key)}
              style={{ flexDirection: 'row', alignItems: 'center', minHeight: 52, paddingVertical: 8, borderTopWidth: gi ? 0.5 : 0, borderTopColor: c.line }}
            >
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[Type.headline, { color: c.text }]}>{title}</Text>
                <Text style={[Type.footnote, { color: c.textSecondary }]}>{sub}</Text>
              </View>
              <Text style={{ color: c.textSecondary, fontSize: 18 }}>{isOpen ? '⌃' : '⌄'}</Text>
            </Pressable>
            {isOpen ? (
              <View style={{ paddingLeft: 12 }}>
                {checks.map((ck, i) => {
                  const f = getFeature(ck.id)!;
                  const l = latest[ck.id];
                  return (
                    <LinkRow
                      key={ck.id}
                      first={i === 0}
                      testID={`pc-${ck.id}`}
                      title={toolName(f, lang)}
                      sub={l ? t('care.pcLast', { v: words(l), date: l.on ? fmt(l.on) : '' }).replace(/ · $/, '') : toolTagline(f, lang)}
                      onPress={() => router.push(ck.route as never)}
                    />
                  );
                })}
              </View>
            ) : null}
          </View>
        );
      })}
      <LinkRow testID="pc-health" title={t(healthKey)} sub={t('care.pcHealthSub')} onPress={() => router.push('/tools/health' as never)} />
    </GlassCard>
  );
}

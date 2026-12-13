import { router } from 'expo-router';
import { Text, View } from 'react-native';

import { Icon } from '@/components/calm';
import { GlassCard } from '@/components/glass';
import { Button, Muted } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { useLang } from '@/lib/i18n';
import type { AirNowReading, AlertKind, Tuned } from '@/lib/official-weather';

const ICON: Record<AlertKind, string> = {
  heat: 'thermometer.sun.fill',
  cold: 'snowflake',
  storm: 'cloud.bolt.rain.fill',
  flood: 'water.waves',
  air: 'aqi.medium',
  fire: 'flame.fill',
  other: 'exclamationmark.triangle.fill',
};

/** Severity → colour pair from the theme (both pass contrast in light and dark). */
function tone(c: ReturnType<typeof useTheme>, level: number) {
  if (level >= 3) return { fg: c.danger, bg: c.dangerSoft };
  if (level === 2) return { fg: c.modest, bg: c.modestBg };
  if (level === 1) return { fg: c.good, bg: c.goodBg };
  return { fg: c.textSecondary, bg: c.backgroundElement };
}

const clock = (d: Date, lang: string, withDay = false) => {
  try {
    return d.toLocaleString(lang, withDay ? { weekday: 'short', hour: 'numeric', minute: '2-digit' } : { hour: 'numeric', minute: '2-digit' });
  } catch {
    return d.toLocaleTimeString();
  }
};

/**
 * Official weather alerts, drawn so the danger reads at a glance: a severity colour stripe and pill,
 * an icon for the kind (heat, cold, storm, flood, air, fire), then the person's own plan tips.
 * The source and time are always shown ("National Weather Service, 2:10 pm"). No animation.
 */
export function OfficialAlerts({
  tuned,
  checkedAt,
  failed,
  air,
  groupWords,
  testID = 'official-alerts',
}: {
  tuned: Tuned[] | null;
  checkedAt: Date | null;
  failed?: boolean;
  air?: { reading: AirNowReading; at: Date } | null;
  groupWords: (g: Tuned['forYou']) => string;
  testID?: string;
}) {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  if (!tuned && !failed && !air) return null;

  return (
    <GlassCard gap={12} testID={testID}>
      <View style={{ gap: 2 }}>
        <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
          {t('wxalerts.h')}
        </Text>
        {checkedAt ? <Muted style={{ fontSize: 13 }}>{t('wxalerts.source', { time: clock(checkedAt, lang) })}</Muted> : null}
      </View>
      {failed ? <Muted>{t('wxalerts.couldnt')}</Muted> : null}
      {tuned && !tuned.length ? <Muted>{t('wxalerts.none')}</Muted> : null}

      {tuned?.map((x) => {
        const a = x.alert;
        const k = tone(c, x.level);
        const sevWord = t(`wxalerts.sev_${a.severity}` as MessageKey);
        return (
          <View key={a.id} testID={`official-alert-${a.kind}`} style={{ flexDirection: 'row', gap: 12, borderRadius: 16, backgroundColor: k.bg, overflow: 'hidden' }}>
            <View style={{ width: 6, backgroundColor: k.fg }} />
            <View style={{ flex: 1, paddingVertical: 12, paddingRight: 12, gap: 6 }}>
              <View accessible accessibilityLabel={t('wxalerts.a11y', { severity: sevWord, event: a.event, headline: a.headline })} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: k.fg, alignItems: 'center', justifyContent: 'center' }}>
                  <Icon sf={ICON[a.kind]} size={22} color={c.background} />
                </View>
                <View style={{ flex: 1, gap: 2 }}>
                  <View style={{ alignSelf: 'flex-start', borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, borderWidth: 1, borderColor: k.fg }}>
                    <Text style={{ color: k.fg, fontSize: 12.5, fontWeight: '800' }}>{sevWord}</Text>
                  </View>
                  <Text style={{ color: c.text, fontSize: 17, fontWeight: '800' }}>{a.event}</Text>
                </View>
              </View>
              <Text style={{ color: c.text, fontSize: 14.5, lineHeight: 20 }}>{a.headline}</Text>
              {a.ends ? <Muted style={{ fontSize: 13 }}>{t('wxalerts.until', { time: clock(new Date(a.ends), lang, true) })}</Muted> : null}
              <Text style={{ color: c.text, fontSize: 15, fontWeight: '700' }}>{x.forYou.length ? t('wxalerts.forYou', { groups: groupWords(x.forYou) }) : t('wxalerts.plan')}</Text>
              {x.tips.map((tip) => (
                <Text key={tip} style={{ color: c.text, fontSize: 15, lineHeight: 21 }}>
                  • {t(`wxalerts.${tip}` as MessageKey)}
                </Text>
              ))}
              {a.instruction ? (
                <Muted style={{ fontSize: 13 }}>
                  {t('wxalerts.more')}: {a.instruction.slice(0, 300)}
                  {a.instruction.length > 300 ? '…' : ''}
                </Muted>
              ) : null}
              <Button
                title={t('wxalerts.ask')}
                variant="ghost"
                onPress={() => router.push(`/tools/chat?q=${encodeURIComponent(t('wxalerts.askQ', { event: a.event }))}` as never)}
              />
            </View>
          </View>
        );
      })}

      {air ? (
        <View accessible style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }} testID="official-air">
          <View style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: tone(c, Math.max(0, air.reading.level - 1)).fg }} />
          <View style={{ flex: 1 }}>
            <Text style={{ color: c.text, fontSize: 16 }}>{t('wxalerts.airOfficial', { aqi: air.reading.aqi, category: air.reading.category })}</Text>
            <Muted style={{ fontSize: 13 }}>{t('wxalerts.airSource', { time: clock(air.at, lang) })}</Muted>
          </View>
        </View>
      ) : null}
    </GlassCard>
  );
}

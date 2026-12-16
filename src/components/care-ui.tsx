import * as Clipboard from 'expo-clipboard';
import { router } from 'expo-router';
import { useState } from 'react';
import { Linking, Platform, Pressable, Text, View } from 'react-native';

import { GlassCard, PressableScale } from '@/components/glass';
import { NoticedInbox } from '@/components/noticed-inbox';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { BLOOD_TYPES, setBloodType, type BloodAnswer } from '@/lib/blood-type';
import { nameWithCredential, type CareMember } from '@/lib/care-team';
import type { Cue } from '@/lib/cues';
import { useLang } from '@/lib/i18n';
import { mapsLink, mapsWebLink } from '@/lib/maps';
import { localeOf } from '@/lib/format';

/**
 * Small building blocks for the care team, the You dashboard and Home: one-tap actions (call,
 * email, directions), doctor and pharmacy cards, cue cards with one clear action, the "I noticed"
 * chip under AI answers, the blood type picker and a tiny trend line. Big text friendly (no fixed
 * heights on text), 44-point targets, and every control has a label.
 */

/** tel: link; an extension is dialed after a pause (the comma). */
export const telUrl = (phone: string, ext?: string) => `tel:${phone.replace(/[^\d+]/g, '')}${ext?.replace(/\D/g, '') ? `,${ext.replace(/\D/g, '')}` : ''}`;
export function fmtDate(d: string, lang: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return d;
  const t = new Date(`${d}T12:00:00`);
  return isNaN(t.getTime()) ? d : t.toLocaleDateString(localeOf(lang), { month: 'short', day: 'numeric', year: 'numeric' });
}
export function mapsUrl(m: Pick<CareMember, 'address' | 'name' | 'mapsUrl'>): string | null {
  const place = m.address || m.name;
  if (!place) return null;
  // Apple Maps on iPhone; on Android a saved Google Maps link, else the default maps app (geo:).
  if (Platform.OS === 'ios') return mapsLink(place);
  return m.mapsUrl || mapsLink(place);
}
const open = (url: string) =>
  Linking.openURL(url).catch(() => {
    // No maps app for maps:/geo: links: try the same place on the web map.
    const q = url.match(/[?&]q=([^&]*)/);
    if (q && /^(maps|geo):/.test(url)) Linking.openURL(mapsWebLink(decodeURIComponent(q[1]))).catch(() => {});
  });

/** A pill button for one action. `primary` = filled. */
export function ActionPill({ label, onPress, primary, icon, testID, a11y }: { label: string; onPress: () => void; primary?: boolean; icon?: string; testID?: string; a11y?: string }) {
  const c = useTheme();
  return (
    <PressableScale
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={a11y ?? label}
      haptic="selection"
      onPress={onPress}
      style={{
        minHeight: 44,
        paddingHorizontal: 14,
        paddingVertical: 8,
        justifyContent: 'center',
        borderRadius: Radius.pill,
        backgroundColor: primary ? c.primary : c.glassFill,
        borderWidth: primary ? 0 : 0.5,
        borderColor: c.glassStroke,
      }}>
      <Text style={{ color: primary ? c.onPrimary : c.text, fontSize: 15, fontWeight: '700' }}>
        {icon ? `${icon} ` : ''}
        {label}
      </Text>
    </PressableScale>
  );
}

/** Call / Email / Directions for a doctor or pharmacy. Only the ones we have details for. */
export function ContactActions({ m, primary }: { m: CareMember; primary?: boolean }) {
  const t = useT();
  const maps = mapsUrl(m);
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {m.phone ? (
        <ActionPill
          primary={primary}
          label={m.phoneExt ? t('care.callExt', { ext: m.phoneExt }) : t('care.call')}
          a11y={`${t('care.call')} ${m.name}, ${m.phone}${m.phoneExt ? `, ${t('care.callExt', { ext: m.phoneExt })}` : ''}`}
          onPress={() => open(telUrl(m.phone, m.phoneExt))}
        />
      ) : null}
      {m.email ? <ActionPill label={t('care.message')} a11y={`${t('care.message')} ${m.name}`} onPress={() => open(`mailto:${m.email}`)} /> : null}
      {m.address ? <ActionPill label={t('care.directions')} a11y={`${t('care.directions')}: ${m.address}`} onPress={() => maps && open(maps)} /> : null}
    </View>
  );
}

export function roleLabel(t: ReturnType<typeof useT>, m: Pick<CareMember, 'role' | 'specialty'>): string {
  return m.role ? t(`care.role_${m.role}` as MessageKey) : m.specialty;
}

/** One doctor: name, role, practice, and the actions. Tap the card for the full page. */
export function DoctorCard({ m, testID }: { m: CareMember; testID?: string }) {
  const c = useTheme();
  const t = useT();
  const role = roleLabel(t, m);
  return (
    <GlassCard padding={14} gap={10} testID={testID}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[nameWithCredential(m), m.isPrimary ? t('care.primary') : '', role, m.practice].filter(Boolean).join(', ')}
        onPress={() => router.push(`/you/doctor/${m.id}` as never)}
        style={{ gap: 2 }}>
        {m.isPrimary ? <Text style={{ color: c.primary, fontSize: 12.5, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.5 }}>{t('care.primary')}</Text> : null}
        <Text style={[Type.headline, { color: c.text }]}>{nameWithCredential(m)} ›</Text>
        {role || m.practice ? <Text style={[Type.subheadline, { color: c.textSecondary }]}>{[role, m.practice].filter(Boolean).join(' · ')}</Text> : null}
      </Pressable>
      <ContactActions m={m} primary />
    </GlassCard>
  );
}

/** A section title with an optional "See all" link. */
export function SectionHead({ title, action, onAction, count }: { title: string; action?: string; onAction?: () => void; count?: number }) {
  const c = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 4 }}>
      <Text accessibilityRole="header" style={[Type.title3, { color: c.text, flexShrink: 1 }]}>
        {title}
        {count ? <Text style={{ color: c.textSecondary }}> · {count}</Text> : null}
      </Text>
      {action && onAction ? (
        <Pressable accessibilityRole="button" accessibilityLabel={`${action}: ${title}`} hitSlop={10} onPress={onAction} style={{ minHeight: 44, justifyContent: 'center' }}>
          <Text style={{ color: c.link, fontWeight: '700', fontSize: 15 }}>{action} ›</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** A recommendation: title, why, and one clear action. */
export function CueCard({ cue, compact }: { cue: Cue; compact?: boolean }) {
  const c = useTheme();
  const t = useT();
  const title = t(cue.title, cue.vars);
  const sub = t(cue.sub, cue.vars);
  const action = t(cue.action, cue.vars);
  return (
    <GlassCard padding={14} gap={8} tint={cue.tint} testID={`cue-${cue.id}`}>
      <Text style={[Type.headline, { color: c.text }]}>{title}</Text>
      {!compact ? <Text style={[Type.subheadline, { color: c.textSecondary }]}>{sub}</Text> : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <ActionPill primary label={action} a11y={`${action}. ${title}`} onPress={() => router.push(cue.route as never)} />
        {cue.alt ? <ActionPill label={t(cue.alt.action, cue.vars)} testID={`cue-${cue.id}-alt`} onPress={() => router.push(cue.alt!.route as never)} /> : null}
      </View>
    </GlassCard>
  );
}

/** "I noticed 2 things for your profile": under an AI answer. Tap to confirm them right there. */
export function LearnedChip({ count, personId }: { count: number; personId: string }) {
  const c = useTheme();
  const t = useT();
  const [open, setOpen] = useState(false);
  if (count <= 0) return null;
  const label = count === 1 ? t('care.noticedChip_one') : t('care.noticedChip', { count });
  return (
    <View style={{ gap: 8 }}>
      <Pressable
        testID="learned-chip"
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint={t('care.noticedChipHint')}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((o) => !o)}
        style={{
          alignSelf: 'flex-start',
          minHeight: 40,
          paddingHorizontal: 12,
          paddingVertical: 8,
          borderRadius: Radius.pill,
          borderWidth: 1,
          borderColor: c.primary,
          backgroundColor: c.glassFill,
        }}>
        <Text style={{ color: c.text, fontSize: 14, fontWeight: '700' }}>
          ✨ {label} {open ? '▴' : '▾'}
        </Text>
      </Pressable>
      {open ? <NoticedInbox personId={personId} /> : null}
    </View>
  );
}

/** A choice chip that can be selected. */
export function ChoiceChip({ label, selected, onPress, testID }: { label: string; selected?: boolean; onPress: () => void; testID?: string }) {
  const c = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
      accessibilityLabel={label}
      onPress={onPress}
      style={{
        minHeight: 44,
        minWidth: 52,
        paddingHorizontal: 14,
        justifyContent: 'center',
        alignItems: 'center',
        borderRadius: Radius.pill,
        backgroundColor: selected ? c.primary : c.glassFill,
        borderWidth: 0.5,
        borderColor: selected ? c.primary : c.glassStroke,
      }}>
      <Text style={{ color: selected ? c.onPrimary : c.text, fontSize: 16, fontWeight: '700' }}>{label}</Text>
    </Pressable>
  );
}

/** A–O, + and −, or "I don't know" (with where to find out). Saves right away when `personId` is given. */
export function BloodTypePicker({ value, onChange, personId }: { value: BloodAnswer | null; onChange?: (v: BloodAnswer) => void; personId?: string }) {
  const c = useTheme();
  const t = useT();
  const pick = async (v: BloodAnswer) => {
    onChange?.(v);
    if (personId) await setBloodType(personId, v).catch(() => {});
  };
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }} accessibilityRole="radiogroup" accessibilityLabel={t('care.blood')}>
        {BLOOD_TYPES.map((b) => (
          <ChoiceChip key={b} testID={`blood-${b}`} label={b} selected={value === b} onPress={() => pick(b)} />
        ))}
        <ChoiceChip testID="blood-unknown" label={t('care.bloodUnknown')} selected={value === 'unknown'} onPress={() => pick('unknown')} />
      </View>
      {value === 'unknown' ? <Text style={[Type.footnote, { color: c.textSecondary }]}>{t('care.bloodHelp')}</Text> : null}
    </View>
  );
}

/** A tiny trend: one bar per value, tallest = highest. Decorative; the label reads the numbers. */
export function Sparkline({ values, label, color }: { values: number[]; label: string; color?: string }) {
  const c = useTheme();
  const v = values.slice(-8);
  if (v.length < 2) return null;
  const lo = Math.min(...v);
  const hi = Math.max(...v);
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={label} style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 3, height: 28 }}>
      {v.map((x, i) => (
        <View
          key={i}
          style={{
            width: 6,
            borderRadius: 3,
            height: hi === lo ? 14 : 6 + ((x - lo) / (hi - lo)) * 22,
            backgroundColor: i === v.length - 1 ? (color ?? c.primary) : c.textSecondary,
            opacity: i === v.length - 1 ? 1 : 0.45,
          }}
        />
      ))}
    </View>
  );
}

/** Copy text and say so. */
export function CopyButton({ text, label }: { text: string; label?: string }) {
  const t = useT();
  const [done, setDone] = useState(false);
  return (
    <ActionPill
      label={done ? t('care.copied') : (label ?? t('care.copy'))}
      onPress={async () => {
        await Clipboard.setStringAsync(text).catch(() => {});
        setDone(true);
        setTimeout(() => setDone(false), 2000);
      }}
    />
  );
}

export function useFmtDate() {
  const { lang } = useLang();
  return (d: string) => fmtDate(d, lang);
}

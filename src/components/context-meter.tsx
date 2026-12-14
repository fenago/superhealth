import { useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';

import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { CLOUD_CONTEXT, CONTEXT_PARTS, DEVICE_CONTEXT, setContextShown, short, useContextShown, type ContextPart, type ContextUse } from '@/lib/ai-context';

const LABEL: Record<ContextPart, 'voice.ctxInstructions' | 'voice.ctxProfile' | 'voice.ctxRecords' | 'voice.ctxConversation' | 'voice.ctxQuestion' | 'voice.ctxAnswer'> = {
  instructions: 'voice.ctxInstructions',
  profile: 'voice.ctxProfile',
  records: 'voice.ctxRecords',
  conversation: 'voice.ctxConversation',
  question: 'voice.ctxQuestion',
  answer: 'voice.ctxAnswer',
};

const WHAT: Record<ContextPart, 'voice.ctxWhat_instructions' | 'voice.ctxWhat_profile' | 'voice.ctxWhat_records' | 'voice.ctxWhat_conversation' | 'voice.ctxWhat_question' | 'voice.ctxWhat_answer'> = {
  instructions: 'voice.ctxWhat_instructions',
  profile: 'voice.ctxWhat_profile',
  records: 'voice.ctxWhat_records',
  conversation: 'voice.ctxWhat_conversation',
  question: 'voice.ctxWhat_question',
  answer: 'voice.ctxWhat_answer',
};

/**
 * The context meter (Ask and hands-free voice): how much of the AI's window the last question used.
 * Closed, it is one slim row: a bar with each part in its own color, the share used and an arrow. Tap it
 * to open the colored parts; tap a part to see what it holds. Compact, Clear and Hide sit in the open
 * view. Shown by default.
 */
export function ContextMeter({
  use,
  where,
  canCompact,
  canClear,
  compacting,
  summary,
  onCompact,
  onClear,
}: {
  use: ContextUse | null;
  where: ContextUse['where'];
  canCompact: boolean;
  /** There is a conversation to clear (even one that never used the AI). */
  canClear?: boolean;
  compacting?: boolean;
  summary?: string;
  onCompact: () => void;
  onClear: () => void;
}) {
  const c = useTheme();
  const t = useT();
  const shown = useContextShown();
  const [open, setOpen] = useState(false);
  const [part, setPart] = useState<ContextPart | null>(null);
  const [showSummary, setShowSummary] = useState(false);
  const COLOR: Record<ContextPart, string> = {
    instructions: c.textSecondary,
    profile: c.accent,
    records: c.primary,
    conversation: c.human,
    question: c.modest,
    answer: c.doctor,
  };
  if (!shown)
    return (
      <Pressable testID="ctx-show" accessibilityRole="button" onPress={() => setContextShown(true)} hitSlop={8} style={{ alignSelf: 'flex-end', minHeight: 32, justifyContent: 'center' }}>
        <Text style={{ color: c.link, fontSize: 13, fontWeight: '600' }}>{t('voice.ctxShow')}</Text>
      </Pressable>
    );

  const limit = use?.limit ?? (where === 'phone' ? DEVICE_CONTEXT : CLOUD_CONTEXT[where]);
  const used = use?.used ?? 0;
  const pct = Math.min(100, Math.round((used / limit) * 100));
  const full = pct >= 70;
  const label = use ? t('voice.ctxOf', { used: short(used), limit: short(limit), pct: String(pct) }) : t('voice.ctxNone');
  const toggle = () => {
    setOpen((o) => !o);
    setPart(null);
  };
  const bar = (height: number) => (
    <View accessible={false} style={{ flex: 1, height, borderRadius: height / 2, backgroundColor: c.line, overflow: 'hidden', flexDirection: 'row' }}>
      {use ? CONTEXT_PARTS.map((p) => (use.parts[p] > 0 ? <View key={p} style={{ width: `${Math.max(1.5, (use.parts[p] / limit) * 100)}%`, backgroundColor: COLOR[p] }} /> : null)) : null}
    </View>
  );

  return (
    <View testID="ctx-meter" style={{ gap: open ? 10 : 0, paddingHorizontal: 12, paddingVertical: open ? 10 : 4, borderRadius: Radius.card, backgroundColor: c.glassFill, borderWidth: 1, borderColor: full ? c.human : c.line }}>
      {/* The slim row: always there, opens and closes the rest. */}
      <Pressable
        testID="ctx-toggle"
        accessibilityRole="button"
        accessibilityLabel={`${t('voice.ctxTitle')}. ${label}`}
        accessibilityHint={t('voice.ctxOpenLabel')}
        accessibilityState={{ expanded: open }}
        onPress={toggle}
        hitSlop={4}
        style={{ minHeight: 36, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={[Type.footnote, { color: c.text, fontWeight: '700' }]}>{t('voice.ctxTitle')}</Text>
        {bar(8)}
        <Text style={[Type.caption1, { color: full ? c.humanText : c.textSecondary, fontVariant: ['tabular-nums'], fontWeight: '600' }]}>{use ? `${pct}%` : '–'}</Text>
        <Text accessible={false} style={{ color: c.textSecondary, fontSize: 12 }}>
          {open ? '▲' : '▼'}
        </Text>
      </Pressable>
      {!open && full ? <Text style={[Type.caption1, { color: c.text, paddingBottom: 4 }]}>{t('voice.ctxFull')}</Text> : null}
      {open ? (
        <>
          <Text style={[Type.footnote, { color: c.textSecondary }]}>{label}</Text>
          {full ? <Text style={[Type.footnote, { color: c.text }]}>{t('voice.ctxFull')}</Text> : null}
          {use ? (
            <>
              {/* Each part as a colored chip: tap one to see what it holds. */}
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {CONTEXT_PARTS.map((p) => {
                  const on = part === p;
                  return (
                    <Pressable
                      key={p}
                      testID={`ctx-part-${p}`}
                      accessibilityRole="button"
                      accessibilityLabel={`${t(LABEL[p])}, ${t('voice.ctxPartShare', { n: short(use.parts[p]), pct: String(Math.round((use.parts[p] / limit) * 1000) / 10) })}`}
                      accessibilityState={{ expanded: on }}
                      onPress={() => setPart(on ? null : p)}
                      style={{ minHeight: 32, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, borderRadius: Radius.pill, borderWidth: on ? 2 : 1, borderColor: on ? COLOR[p] : c.line, backgroundColor: on ? c.background : 'transparent' }}>
                      <View accessible={false} style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: COLOR[p] }} />
                      <Text style={[Type.caption1, { color: c.text, fontWeight: on ? '700' : '500' }]}>{t(LABEL[p])}</Text>
                      <Text style={[Type.caption1, { color: c.textSecondary, fontVariant: ['tabular-nums'] }]}>{short(use.parts[p])}</Text>
                    </Pressable>
                  );
                })}
              </View>
              {part ? (
                <View accessibilityLiveRegion="polite" style={{ gap: 4, padding: 10, borderRadius: 12, borderLeftWidth: 4, borderLeftColor: COLOR[part], backgroundColor: c.background }}>
                  <Text style={[Type.footnote, { color: c.text, fontWeight: '700' }]}>
                    {`${t(LABEL[part])} · ${t('voice.ctxPartShare', { n: short(use.parts[part]), pct: String(Math.round((use.parts[part] / limit) * 1000) / 10) })}`}
                  </Text>
                  <Text style={[Type.footnote, { color: c.text }]}>{t(WHAT[part])}</Text>
                </View>
              ) : (
                <Text style={[Type.caption1, { color: c.textSecondary }]}>{t('voice.ctxTapPart')}</Text>
              )}
            </>
          ) : null}
          {summary ? (
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: showSummary }} onPress={() => setShowSummary((x) => !x)} style={{ gap: 4 }}>
              <Text style={[Type.footnote, { color: c.link, fontWeight: '600' }]}>{t('voice.ctxCompacted')}</Text>
              {showSummary ? <Text style={[Type.footnote, { color: c.text }]}>{summary}</Text> : null}
            </Pressable>
          ) : null}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <MeterButton testID="ctx-compact" label={compacting ? t('voice.ctxCompacting') : t('voice.ctxCompact')} a11y={t('voice.ctxCompactLabel')} onPress={onCompact} disabled={!canCompact || compacting} busy={compacting} />
            <MeterButton testID="ctx-clear" label={t('voice.ctxClear')} a11y={t('voice.ctxClearLabel')} onPress={onClear} disabled={!canClear && !use && !summary} />
            <MeterButton testID="ctx-hide" label={t('voice.ctxHide')} onPress={() => setContextShown(false)} />
          </View>
        </>
      ) : null}
    </View>
  );
}

function MeterButton({ label, a11y, onPress, disabled, busy, testID }: { label: string; a11y?: string; onPress: () => void; disabled?: boolean; busy?: boolean; testID?: string }) {
  const c = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={a11y ?? label}
      accessibilityState={{ disabled: !!disabled, busy: !!busy }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        flex: 1,
        minHeight: 40,
        borderRadius: 20,
        flexDirection: 'row',
        gap: 6,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 1,
        borderColor: c.line,
        backgroundColor: c.background,
        opacity: disabled ? 0.45 : pressed ? 0.75 : 1,
      })}>
      {busy ? <ActivityIndicator size="small" /> : null}
      <Text style={[Type.footnote, { color: c.text, fontWeight: '700' }]}>{label}</Text>
    </Pressable>
  );
}

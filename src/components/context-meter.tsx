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

/**
 * The context meter (Ask and hands-free voice): how much of the AI's window the last question used, in
 * parts, with Compact (summarize the earlier messages), Clear and Hide. Shown by default.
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
  const [showSummary, setShowSummary] = useState(false);
  const COLOR: Record<ContextPart, string> = {
    instructions: c.textSecondary,
    profile: c.accent,
    records: c.primary,
    conversation: c.human,
    question: c.humanText,
    answer: c.link,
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

  return (
    <View testID="ctx-meter" style={{ gap: 8, padding: 12, borderRadius: Radius.card, backgroundColor: c.glassFill, borderWidth: 1, borderColor: full ? c.human : c.line }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${t('voice.ctxTitle')}. ${label}`}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((o) => !o)}
        style={{ gap: 6 }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
          <Text style={[Type.subheadline, { color: c.text, fontWeight: '700' }]}>{t('voice.ctxTitle')}</Text>
          <Text style={[Type.footnote, { color: c.textSecondary, flex: 1 }]} numberOfLines={2}>
            {label}
          </Text>
          <Text accessible={false} style={{ color: c.textSecondary, fontSize: 12 }}>
            {open ? '▲' : '▼'}
          </Text>
        </View>
        {/* The bar: each part in its own color, against the whole window. */}
        <View accessible={false} style={{ height: 10, borderRadius: 5, backgroundColor: c.line, overflow: 'hidden', flexDirection: 'row' }}>
          {use
            ? CONTEXT_PARTS.map((p) =>
                use.parts[p] > 0 ? <View key={p} style={{ width: `${Math.max(0.8, (use.parts[p] / limit) * 100)}%`, backgroundColor: COLOR[p] }} /> : null,
              )
            : null}
        </View>
      </Pressable>
      {full ? <Text style={[Type.footnote, { color: c.text }]}>{t('voice.ctxFull')}</Text> : null}
      {open && use ? (
        <View style={{ gap: 4 }}>
          {CONTEXT_PARTS.map((p) => (
            <View key={p} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <View accessible={false} style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: COLOR[p] }} />
              <Text style={[Type.footnote, { color: c.text, flex: 1 }]}>{t(LABEL[p])}</Text>
              <Text style={[Type.footnote, { color: c.textSecondary, fontVariant: ['tabular-nums'] }]}>{short(use.parts[p])}</Text>
            </View>
          ))}
          <Text style={[Type.footnote, { color: c.textSecondary }]}>{t('voice.ctxHint')}</Text>
        </View>
      ) : null}
      {summary ? (
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: showSummary }} onPress={() => setShowSummary((s) => !s)} style={{ gap: 4 }}>
          <Text style={[Type.footnote, { color: c.link, fontWeight: '600' }]}>{t('voice.ctxCompacted')}</Text>
          {showSummary ? <Text style={[Type.footnote, { color: c.text }]}>{summary}</Text> : null}
        </Pressable>
      ) : null}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <MeterButton testID="ctx-compact" label={compacting ? t('voice.ctxCompacting') : t('voice.ctxCompact')} a11y={t('voice.ctxCompactLabel')} onPress={onCompact} disabled={!canCompact || compacting} busy={compacting} />
        <MeterButton testID="ctx-clear" label={t('voice.ctxClear')} a11y={t('voice.ctxClearLabel')} onPress={onClear} disabled={!canClear && !use && !summary} />
        <MeterButton testID="ctx-hide" label={t('voice.ctxHide')} onPress={() => setContextShown(false)} />
      </View>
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

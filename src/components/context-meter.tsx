import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { Icon } from '@/components/calm';

import { Type } from '@/constants/theme';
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
 * The context meter (Ask and the chat sheet): how much of the AI's window the last question used.
 * One quiet line: "Context 27% · 2.2k of 8.2k", with Compact, Clear and Hide as plain words, and a hairline
 * bar under it with each part in its own color. Tap the line to open a small legend; tap a part to read what
 * it holds. Shown by default.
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
      <Pressable testID="ctx-show" accessibilityRole="button" onPress={() => setContextShown(true)} hitSlop={10} style={{ alignSelf: 'flex-end', minHeight: 28, justifyContent: 'center' }}>
        <Text style={[Type.caption1, { color: c.textSecondary }]}>{t('voice.ctxShow')}</Text>
      </Pressable>
    );

  const limit = use?.limit ?? (where === 'phone' ? DEVICE_CONTEXT : CLOUD_CONTEXT[where]);
  const used = use?.used ?? 0;
  const pct = Math.min(100, Math.round((used / limit) * 100));
  const full = pct >= 70;
  const label = use ? t('voice.ctxOf', { used: short(used), limit: short(limit), pct: String(pct) }) : t('voice.ctxNone');
  const share = (p: ContextPart) => t('voice.ctxPartShare', { n: short(use?.parts[p] ?? 0), pct: String(Math.round(((use?.parts[p] ?? 0) / limit) * 1000) / 10) });
  const toggle = () => {
    setOpen((o) => !o);
    setPart(null);
  };

  return (
    <View testID="ctx-meter" style={{ gap: 6 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <Pressable
          testID="ctx-toggle"
          accessibilityRole="button"
          accessibilityLabel={`${t('voice.ctxTitle')}. ${label}`}
          accessibilityHint={t('voice.ctxOpenLabel')}
          accessibilityState={{ expanded: open }}
          onPress={toggle}
          hitSlop={8}
          style={{ flex: 1, minHeight: 28, flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          <Icon sf="gauge.with.dots.needle.33percent" size={13} color={full ? c.humanText : c.textSecondary} />
          <Text numberOfLines={1} style={[Type.caption1, { color: c.textSecondary, flexShrink: 1 }]}>
            <Text style={{ color: full ? c.humanText : c.text, fontWeight: '700' }}>{use ? `${t('voice.ctxShort')} ${pct}%` : t('voice.ctxShort')}</Text>
            {use ? `  ·  ${short(used)} / ${short(limit)}` : ''}
          </Text>
          <Icon sf={open ? 'chevron.up' : 'chevron.down'} size={10} color={c.textSecondary} />
        </Pressable>
        <TextAction testID="ctx-compact" label={compacting ? t('voice.ctxCompacting') : t('voice.ctxCompact')} a11y={t('voice.ctxCompactLabel')} onPress={onCompact} disabled={!canCompact || compacting} />
        <TextAction testID="ctx-clear" label={t('voice.ctxClear')} a11y={t('voice.ctxClearLabel')} onPress={onClear} disabled={!canClear && !use && !summary} />
        <TextAction testID="ctx-hide" label={t('voice.ctxHide')} onPress={() => setContextShown(false)} />
      </View>
      {/* The hairline bar: each part in its own color. */}
      <View accessible={false} style={{ height: 4, borderRadius: 2, backgroundColor: c.line, overflow: 'hidden', flexDirection: 'row' }}>
        {use ? CONTEXT_PARTS.map((p) => (use.parts[p] > 0 ? <View key={p} style={{ width: `${Math.max(1, (use.parts[p] / limit) * 100)}%`, backgroundColor: COLOR[p] }} /> : null)) : null}
      </View>
      {full && !open ? <Text style={[Type.caption1, { color: c.textSecondary }]}>{t('voice.ctxFull')}</Text> : null}
      {open ? (
        <View style={{ gap: 6 }}>
          {use ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 14, rowGap: 2 }}>
              {CONTEXT_PARTS.map((p) => {
                const on = part === p;
                return (
                  <Pressable
                    key={p}
                    testID={`ctx-part-${p}`}
                    accessibilityRole="button"
                    accessibilityLabel={`${t(LABEL[p])}, ${share(p)}`}
                    accessibilityState={{ expanded: on }}
                    onPress={() => setPart(on ? null : p)}
                    hitSlop={4}
                    style={{ minHeight: 26, flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                    <View accessible={false} style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: COLOR[p] }} />
                    <Text style={[Type.caption1, { color: c.text, fontWeight: on ? '700' : '400', textDecorationLine: on ? 'underline' : 'none' }]}>
                      {t(LABEL[p])} <Text style={{ color: c.textSecondary, fontVariant: ['tabular-nums'] }}>{short(use.parts[p])}</Text>
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}
          <Text accessibilityLiveRegion="polite" style={[Type.caption1, { color: c.textSecondary, fontWeight: '400' }]}>
            {part ? `${t(LABEL[part])}: ${share(part)}. ${t(WHAT[part])}` : use ? `${label}. ${t('voice.ctxTapPart')}` : label}
          </Text>
          {full ? <Text style={[Type.caption1, { color: c.text, fontWeight: '400' }]}>{t('voice.ctxFull')}</Text> : null}
          {summary ? (
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: showSummary }} onPress={() => setShowSummary((x) => !x)} style={{ gap: 4 }}>
              <Text style={[Type.caption1, { color: c.link }]}>{t('voice.ctxCompacted')}</Text>
              {showSummary ? <Text style={[Type.footnote, { color: c.text }]}>{summary}</Text> : null}
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

/** Compact, Clear, Hide: plain words, no boxes. */
function TextAction({ label, a11y, onPress, disabled, testID }: { label: string; a11y?: string; onPress: () => void; disabled?: boolean; testID?: string }) {
  const c = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={a11y ?? label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={10}
      style={({ pressed }) => ({ minHeight: 28, justifyContent: 'center', opacity: disabled ? 0.4 : pressed ? 0.6 : 1 })}>
      <Text style={[Type.caption1, { color: c.text, fontWeight: '600' }]}>{label}</Text>
    </Pressable>
  );
}

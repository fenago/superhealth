import { useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';

import { Icon } from '@/components/calm';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { CONTEXT_PARTS, short, type ContextPart, type ContextUse } from '@/lib/ai-context';
import { isSensitiveName } from '@/lib/sensitive';

const label = (p: ContextPart) => `voice.ctx${p[0].toUpperCase()}${p.slice(1)}` as `voice.ctx${Capitalize<ContextPart>}`;
const what = (p: ContextPart) => `voice.ctxWhat_${p}` as const;

function useColors(): Record<ContextPart, string> {
  const c = useTheme();
  return { instructions: c.textSecondary, profile: c.accent, records: c.primary, conversation: c.human, checks: c.strong, question: c.modest, answer: c.doctor };
}

const percent = (n: number, limit: number) => Math.min(100, Math.round((n / limit) * 100));

/** Each part in its own color, against everything the model can read at once. */
function Bar({ use, limit, height }: { use: ContextUse | null; limit: number; height: number }) {
  const c = useTheme();
  const color = useColors();
  return (
    <View accessible={false} style={{ height, borderRadius: height / 2, backgroundColor: c.line, overflow: 'hidden', flexDirection: 'row' }}>
      {use ? CONTEXT_PARTS.map((p) => (use.parts[p] > 0 ? <View key={p} style={{ width: `${(use.parts[p] / limit) * 100}%`, minWidth: 1, backgroundColor: color[p] }} /> : null)) : null}
    </View>
  );
}

/** The quiet "Context 27%" by the chat box. Tap it for what filled it (ContextDetails). */
export function ContextToggle({ use, limit, open, onPress }: { use: ContextUse | null; limit: number; open: boolean; onPress: () => void }) {
  const c = useTheme();
  const t = useT();
  const pct = percent(use?.used ?? 0, limit);
  const full = pct >= 70;
  return (
    <Pressable
      testID="ctx-toggle"
      accessibilityRole="button"
      accessibilityLabel={`${t('voice.ctxTitle')}. ${t('voice.ctxOf', { used: short(use?.used ?? 0), limit: short(limit), pct: String(pct) })}`}
      accessibilityHint={t('voice.ctxOpenLabel')}
      accessibilityState={{ expanded: open }}
      onPress={onPress}
      hitSlop={{ top: 8, bottom: 8, left: 6, right: 4 }}
      style={{ minHeight: 28, justifyContent: 'center', gap: 3 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
        <Text style={[Type.caption1, { color: full ? c.humanText : c.textSecondary, fontWeight: full ? '700' : '400', fontVariant: ['tabular-nums'] }]}>
          {t('voice.ctxShort')} {pct}%
        </Text>
        <Icon sf={open ? 'chevron.up' : 'chevron.down'} size={9} color={c.textSecondary} />
      </View>
      {/* Laid over the row's own width, so the bar never makes the line wider. */}
      <View style={{ height: 2 }}>
        <View style={{ position: 'absolute', left: 0, right: 0, top: 0 }}>
          <Bar use={use} limit={limit} height={2} />
        </View>
      </View>
    </Pressable>
  );
}

/**
 * What the AI read for the last answer: how full its window was, by what, and the words themselves.
 * Tap a part to read exactly what the AI got. Private items are counted, not shown, like the rest of the chat.
 */
export function ContextDetails({
  use,
  limit,
  model,
  knows,
  canCompact,
  compacting,
  summary,
  onCompact,
}: {
  use: ContextUse | null;
  limit: number;
  model: string;
  /** "Knows your whole health record" or "Private chat". */
  knows: string;
  canCompact: boolean;
  compacting?: boolean;
  summary?: string;
  onCompact: () => void;
}) {
  const c = useTheme();
  const t = useT();
  const color = useColors();
  const [part, setPart] = useState<ContextPart | null>(null);
  const [showSummary, setShowSummary] = useState(false);
  const used = use?.used ?? 0;
  const pct = percent(used, limit);
  const small = [Type.caption1, { color: c.textSecondary, fontWeight: '400' as const }];
  const share = (n: number) => `${Math.round((n / limit) * 1000) / 10}%`;

  return (
    <View testID="ctx-details" style={{ gap: 10, paddingVertical: 10 }}>
      <View style={{ gap: 3 }}>
        <Text accessibilityRole="header" style={[Type.subheadline, { color: c.text, fontWeight: '600' }]}>{t('voice.ctxTitle')}</Text>
        <Text style={small}>{use ? `${model} · ${t('voice.ctxOf', { used: short(used), limit: short(limit), pct: String(pct) })}` : t('voice.ctxNone')}</Text>
        <Text style={small}>{knows}</Text>
      </View>
      <Bar use={use} limit={limit} height={8} />
      {pct >= 70 ? <Text style={[Type.caption1, { color: c.humanText }]}>{t('voice.ctxFull')}</Text> : null}
      {use?.trimmed ? <Text style={small}>{t('voice.ctxTrimmed')}</Text> : null}
      {use ? (
        <View>
          {CONTEXT_PARTS.filter((p) => use.parts[p] > 0).map((p) => {
            const on = part === p;
            return (
              <View key={p} style={{ borderTopWidth: 0.5, borderColor: c.line }}>
                <Pressable
                  testID={`ctx-part-${p}`}
                  accessibilityRole="button"
                  accessibilityLabel={`${t(label(p))}, ${t('voice.ctxPartShare', { n: short(use.parts[p]), pct: String(Math.round((use.parts[p] / limit) * 1000) / 10) })}`}
                  accessibilityState={{ expanded: on }}
                  onPress={() => setPart(on ? null : p)}
                  style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <View accessible={false} style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color[p] }} />
                  <Text style={[Type.footnote, { color: c.text, flex: 1, fontWeight: on ? '700' : '400' }]}>{t(label(p))}</Text>
                  <Text style={[Type.caption1, { color: c.textSecondary, fontWeight: '400', fontVariant: ['tabular-nums'] }]}>
                    {short(use.parts[p])} · {share(use.parts[p])}
                  </Text>
                  <Icon sf={on ? 'chevron.up' : 'chevron.down'} size={10} color={c.textSecondary} />
                </Pressable>
                {on ? <PartText part={p} text={use.texts[p]} /> : null}
              </View>
            );
          })}
          <View style={{ minHeight: 40, flexDirection: 'row', alignItems: 'center', gap: 8, borderTopWidth: 0.5, borderColor: c.line }}>
            <View accessible={false} style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: c.line }} />
            <Text style={[Type.footnote, { color: c.textSecondary, flex: 1 }]}>{t('voice.ctxFree')}</Text>
            <Text style={[Type.caption1, { color: c.textSecondary, fontWeight: '400' }]}>
              {short(Math.max(0, limit - used))} · {share(Math.max(0, limit - used))}
            </Text>
          </View>
        </View>
      ) : null}
      <Text style={small}>{t('voice.ctxHint')}</Text>
      {canCompact ? (
        <Pressable testID="ctx-compact" accessibilityRole="button" accessibilityLabel={t('voice.ctxCompactLabel')} accessibilityState={{ disabled: !!compacting }} disabled={compacting} onPress={onCompact} style={{ minHeight: 44, justifyContent: 'center', opacity: compacting ? 0.5 : 1 }}>
          <Text style={[Type.footnote, { color: c.link, fontWeight: '700' }]}>{t(compacting ? 'voice.ctxCompacting' : 'voice.ctxCompact')}</Text>
        </Pressable>
      ) : null}
      {summary ? (
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: showSummary }} onPress={() => setShowSummary((x) => !x)} style={{ minHeight: 44, justifyContent: 'center', gap: 4 }}>
          <Text style={[Type.caption1, { color: c.link }]}>{t('voice.ctxCompacted')}</Text>
          {showSummary ? <Text style={[Type.footnote, { color: c.text }]}>{summary}</Text> : null}
        </Pressable>
      ) : null}
    </View>
  );
}

/** Parts that can name a private test, medicine or condition. */
const MAY_BE_PRIVATE: ContextPart[] = ['profile', 'records', 'checks'];

function PartText({ part, text }: { part: ContextPart; text: string }) {
  const c = useTheme();
  const t = useT();
  const lines = text.split('\n');
  const open = MAY_BE_PRIVATE.includes(part) ? lines.filter((l) => !isSensitiveName(l)) : lines;
  const hidden = lines.length - open.length;
  return (
    <View style={{ gap: 6, paddingBottom: 10 }}>
      <Text style={[Type.caption1, { color: c.textSecondary, fontWeight: '400' }]}>{t(what(part))}</Text>
      <ScrollView testID={`ctx-text-${part}`} nestedScrollEnabled style={{ maxHeight: 220, borderRadius: Radius.sm, backgroundColor: c.backgroundElement }} contentContainerStyle={{ padding: 10 }}>
        <Text selectable style={[Type.caption1, { color: c.text, fontWeight: '400' }]}>{open.join('\n').trim()}</Text>
      </ScrollView>
      {hidden ? <Text style={[Type.caption1, { color: c.textSecondary, fontWeight: '400' }]}>{t('voice.cxPrivateItems', { count: hidden })}</Text> : null}
    </View>
  );
}

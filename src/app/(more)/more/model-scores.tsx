import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { AccessibilityInfo, Text, View } from 'react-native';

import { GlassButton, GlassCard } from '@/components/glass';
import { Muted, Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { forgetLearned, modelScoreboard, modelStatus, revertToBundledModel, selfLearnStatus, undoSelfLearn } from '@/lib/health-graph/learn';
import { forgetStepLearning } from '@/lib/next-steps/log';
import type { LearnEvent } from '@/lib/health-graph/self-learn';
import type { HeadScore, Score } from '@/lib/pocket-graph/learn/score';
import { usePeople } from '@/lib/people';

const KNOWN_HEADS = new Set(['link', 'same', 'odd', 'missing_labs', 'lab_trajectory', 'next_care_step', 'er_visit_12m', 'early_risk_3y', 'medicine_savings', 'refill_gap', 'side_effect', 'cost_of_care', 'next_question', 'repeat_too_soon', 'oop_year', 'helped_reach_goal', 'where_to_go']);
const plain = (s: string) => s.replace(/_/g, ' ');
const Q_KINDS = new Set(['medicine', 'lab', 'reading', 'visit', 'money', 'other']);

/**
 * "How well suggestions fit you": the on-phone scoreboard (pocket-graph/learn/score.ts). Per kind of suggestion and
 * per item, from the person's own Yes / No / Undo answers in the last 90 days. Nothing here leaves the phone.
 */
export default function ModelScores() {
  const c = useTheme();
  const t = useT();
  const { active } = usePeople();
  const [rows, setRows] = useState<HeadScore[] | null>(null);
  const [status, setStatus] = useState<{ id: string | null; from: string | null; version: string | null } | null>(null);
  const [self, setSelf] = useState<{ events: LearnEvent[]; gaps: { term: string; asked: number }[]; rated?: { helpful: number; wrong: number; acted: number } | null } | null>(null);

  // "Forget what the app learned": a second tap to be sure, then what happened in words.
  const [forget, setForget] = useState<'idle' | 'ask' | 'busy' | 'done' | 'fail'>('idle');

  const load = useCallback(() => {
    modelStatus()
      .then(setStatus)
      .catch(() => setStatus({ id: null, from: null, version: null }));
    modelScoreboard(active)
      .then((r) => setRows(r ?? []))
      .catch(() => setRows([]));
    selfLearnStatus(active)
      .then(setSelf)
      .catch(() => setSelf(null));
  }, [active]);
  useFocusEffect(load);

  const headName = (h: string) => t((KNOWN_HEADS.has(h) ? `learn.scoreHead_${h}` : 'learn.scoreHead_other') as MessageKey);
  const right = (s: Score) => (s.accuracy == null ? t('learn.scoreNoAnswers') : t('learn.scoreRight', { pct: Math.round(s.accuracy * 100) }));
  const line = (name: string, s: Score) => t('learn.scoreLine', { head: name, shown: s.shown, yes: s.accepted, no: s.rejected, undone: s.undone, right: right(s) });

  /** The share of Yes among answers, as a bar (a picture of the same numbers the label reads out). */
  const bar = (s: Score) => (
    <View accessible={false} importantForAccessibility="no-hide-descendants" style={{ height: 8, borderRadius: 4, backgroundColor: c.line, overflow: 'hidden' }}>
      <View style={{ width: `${Math.round((s.accuracy ?? 0) * 100)}%`, height: 8, backgroundColor: c.accent }} />
    </View>
  );
  const counts = (s: Score) => (
    <Text style={[Type.footnote, { color: c.textSecondary }]}>
      {t('learn.scoreShown')} {s.shown} · {t('learn.scoreYes')} {s.accepted} · {t('learn.scoreNo')} {s.rejected} · {t('learn.scoreUndone')} {s.undone}
    </Text>
  );

  /** One change in plain words: "head|item" is the kind of suggestion (and its item), the rest say what changed. */
  const eventWhat = (e: LearnEvent) => {
    if (e.kind === 'muted' || e.kind === 'easier') {
      const [head, item] = e.detail.split('|');
      return item ? `${headName(head)}: ${plain(item)}` : headName(head);
    }
    if (e.kind === 'forecast_wider' || e.kind === 'forecast_off') return plain(e.detail);
    if (e.kind === 'word') return e.detail.replace(' → ', ' = ');
    // A kind of question (self-learn.ts questionKind), in their language.
    if ((e.kind === 'stricter' || e.kind === 'careful') && Q_KINDS.has(e.detail)) return t(`learn.qkind_${e.detail}` as MessageKey);
    return e.detail;
  };
  const eventLine = (e: LearnEvent) => t(`learn.self_${e.kind}` as MessageKey, { what: eventWhat(e) });
  const undoable = (e: LearnEvent) => !e.undone && e.kind !== 'easier' && e.kind !== 'forecast_wider';

  return (
    <Screen noTopInset>
      <Muted key="intro">{t('learn.scoreIntro')}</Muted>
      <Text key="model" testID="scores-model" style={[Type.footnote, { color: c.textSecondary }]}>
        {status?.version ? t('learn.scoreModel', { version: status.version }) : status ? t('learn.scoreNoModel') : ''}
      </Text>
      {rows && !rows.length ? <Muted key="empty">{t('learn.scoreEmpty')}</Muted> : null}
      {(rows ?? []).map((h) => {
        const name = headName(h.head);
        return (
          <GlassCard key={h.head} gap={8} testID={`scores-${h.head}`}>
            <View accessible accessibilityLabel={line(name, h)} style={{ gap: 6 }}>
              <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
                {name}
              </Text>
              <Text style={[Type.body, { color: c.text, fontWeight: '600' }]}>{right(h)}</Text>
              {bar(h)}
              {counts(h)}
            </View>
            {h.items.length > 1
              ? h.items.slice(0, 6).map((it) => (
                  <View key={it.item} accessible accessibilityLabel={line(plain(it.item), it)} style={{ gap: 4, paddingTop: 8, borderTopWidth: 0.5, borderTopColor: c.line }}>
                    <Text style={[Type.subheadline, { color: c.text, fontWeight: '600' }]}>{plain(it.item)}</Text>
                    <Text style={[Type.footnote, { color: c.textSecondary }]}>{right(it)}</Text>
                    {counts(it)}
                  </View>
                ))
              : null}
          </GlassCard>
        );
      })}
      {self ? (
        <GlassCard key="self" gap={8} testID="scores-self">
          <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
            {t('learn.selfTitle')}
          </Text>
          <Text style={[Type.footnote, { color: c.textSecondary }]}>{t('learn.selfIntro')}</Text>
          {!self.events.length ? <Text style={[Type.body, { color: c.text }]}>{t('learn.selfEmpty')}</Text> : null}
          {self.rated && self.rated.helpful + self.rated.wrong + self.rated.acted > 0 ? (
            <Text testID="scores-rated" style={[Type.footnote, { color: c.textSecondary }]}>
              {t('learn.selfRated', { helpful: self.rated.helpful, wrong: self.rated.wrong, acted: self.rated.acted })}
            </Text>
          ) : null}
          {self.events.slice(0, 12).map((e) => (
            <View key={`${e.kind}|${e.detail}`} style={{ gap: 4, paddingTop: 8, borderTopWidth: 0.5, borderTopColor: c.line }}>
              <Text style={[Type.body, { color: e.undone ? c.textSecondary : c.text }]}>{eventLine(e)}</Text>
              {e.undone ? <Text style={[Type.footnote, { color: c.textSecondary }]}>{t('learn.selfUndone')}</Text> : null}
              {undoable(e) ? (
                <GlassButton
                  testID={`scores-self-undo-${e.kind}`}
                  variant="glass"
                  title={`${t('learn.selfUndo')}: ${eventWhat(e)}`}
                  onPress={async () => {
                    await undoSelfLearn(active, e);
                    AccessibilityInfo.announceForAccessibility(t('learn.selfUndone'));
                    load();
                  }}
                />
              ) : null}
            </View>
          ))}
          {self.gaps.length ? (
            <View style={{ gap: 4, paddingTop: 8, borderTopWidth: 0.5, borderTopColor: c.line }}>
              <Text style={[Type.subheadline, { color: c.text, fontWeight: '600' }]}>{t('learn.selfGapsTitle')}</Text>
              {self.gaps.map((g) => (
                <Text key={g.term} style={[Type.footnote, { color: c.textSecondary }]}>
                  {t('learn.selfGapLine', { term: g.term, n: g.asked })}
                </Text>
              ))}
            </View>
          ) : null}
        </GlassCard>
      ) : null}
      <GlassCard key="forget" gap={8} testID="scores-forget">
        <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
          {t('learn.forgetTitle')}
        </Text>
        <Text style={[Type.footnote, { color: c.textSecondary }]}>{t('learn.forgetIntro')}</Text>
        {forget === 'ask' || forget === 'busy' ? (
          <View style={{ gap: 8 }}>
            <Text accessibilityLiveRegion="polite" style={[Type.body, { color: c.text, fontWeight: '600' }]}>
              {t('learn.forgetAsk')}
            </Text>
            <GlassButton
              testID="scores-forget-yes"
              title={t('learn.forgetYes')}
              disabled={forget === 'busy'}
              onPress={async () => {
                setForget('busy');
                const ok = await forgetLearned(active).catch(() => false);
                await forgetStepLearning(active).catch(() => {});
                setForget(ok ? 'done' : 'fail');
                AccessibilityInfo.announceForAccessibility(t(ok ? 'learn.forgetDone' : 'learn.forgetFail'));
                load();
              }}
            />
            <GlassButton testID="scores-forget-keep" variant="glass" title={t('learn.forgetKeep')} onPress={() => setForget('idle')} />
          </View>
        ) : (
          <>
            {forget === 'done' || forget === 'fail' ? (
              <Text accessibilityLiveRegion="polite" style={[Type.body, { color: forget === 'fail' ? c.danger : c.text }]}>
                {t(forget === 'done' ? 'learn.forgetDone' : 'learn.forgetFail')}
              </Text>
            ) : null}
            <GlassButton testID="scores-forget-go" variant="glass" title={t('learn.forgetGo')} onPress={() => setForget('ask')} />
          </>
        )}
      </GlassCard>
      {status?.from && status.from !== 'app' ? (
        <GlassButton
          key="bundled"
          testID="scores-use-bundled"
          variant="glass"
          title={t('learn.scoreUseBundled')}
          onPress={async () => {
            await revertToBundledModel();
            AccessibilityInfo.announceForAccessibility(t('learn.scoreUsingBundled'));
            load();
          }}
        />
      ) : null}
    </Screen>
  );
}

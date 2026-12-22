import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';

import { GlassButton, GlassCard } from '@/components/glass';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import * as L from '@/lib/health-graph/learn';
import { usePeople } from '@/lib/people';
import AsyncStorage from '@/lib/store';
import { loadCareSummary } from '@/lib/use-care';

/**
 * What the on-phone graph model adds to a screen, each shown only when it passes the plain rules (learn-rules.ts) and
 * nothing at all otherwise: a likely range for the next A1c or blood pressure, "do you need this test again so soon?",
 * where everyday care for their conditions usually starts, and the one answer that would help.
 */
function useModel<T>(run: (person: string) => Promise<T | null>): [T | null, () => void] {
  const { active } = usePeople();
  const [got, setGot] = useState<{ person: string; run: unknown; v: T | null } | null>(null);
  const turn = useRef(0);
  const refresh = useCallback(() => {
    const me = ++turn.current;
    (async () => ((await L.modelReady(active)) ? run(active) : null))()
      .catch(() => null)
      .then((v) => {
        if (me === turn.current) setGot({ person: active, run, v });
      });
  }, [active, run]);
  useFocusEffect(
    useCallback(() => {
      refresh();
      return () => void turn.current++;
    }, [refresh]),
  );
  useEffect(() => L.onModelReady((p) => void (p === active && refresh())), [active, refresh]);
  return [got && got.person === active && got.run === run ? got.v : null, refresh];
}

const a1cRange = (p: string) => L.labForecast(p, 'a1c');
/** Under the A1c trend: the likely range of the next one. */
export function A1cForecast() {
  const c = useTheme();
  const t = useT();
  const [f] = useModel(a1cRange);
  if (!f) return null;
  return (
    <GlassCard padding={14} gap={4} testID="forecast-a1c">
      <Text style={[Type.subheadline, { color: c.text, fontWeight: '600' }]}>{t('learn.mnForecast', { test: t('learn.mnTest_a1c'), lo: f.lo.toFixed(1), hi: f.hi.toFixed(1) })}</Text>
      <Text style={[Type.footnote, { color: c.textSecondary }]}>{t('learn.mnForecastSub')}</Text>
    </GlassCard>
  );
}

const bpRange = async (p: string) => {
  const s = await L.labForecast(p, 'systolic_bp');
  const d = s && (await L.labForecast(p, 'diastolic_bp'));
  return s && d ? { s, d } : null;
};
/** Under the average blood pressure: the likely range of the next one (both numbers or neither). */
export function BpForecast() {
  const c = useTheme();
  const t = useT();
  const [f] = useModel(bpRange);
  if (!f) return null;
  const n = Math.round;
  return (
    <GlassCard padding={14} gap={4} testID="forecast-bp">
      <Text style={[Type.subheadline, { color: c.text, fontWeight: '600' }]}>{t('learn.mnForecastBp', { slo: n(f.s.lo), shi: n(f.s.hi), dlo: n(f.d.lo), dhi: n(f.d.hi) })}</Text>
      <Text style={[Type.footnote, { color: c.textSecondary }]}>{t('learn.mnForecastSub')}</Text>
    </GlassCard>
  );
}

/** A lab-history series or a lab-shopping test → the model's lab group. */
const GROUP: Record<string, string> = { a1c: 'a1c', lipid: 'lipid_panel', ldl: 'lipid_panel', hdl: 'lipid_panel', tg: 'lipid_panel', chol: 'lipid_panel', tsh: 'tsh', b12: 'vitamin_b12' };
const soon = (p: string) => L.repeatTooSoon(p, { surface: 'screen' });
/** On a test's history and where it is sold: the last two were close together, so ask before paying again. */
export function TooSoonNote({ test }: { test: string }) {
  const c = useTheme();
  const t = useT();
  const [xs] = useModel(soon);
  const group = GROUP[test];
  if (!group || !xs?.some((x) => x.group === group)) return null;
  return (
    <GlassCard padding={14} gap={4} testID={`too-soon-${test}`}>
      <Text style={[Type.subheadline, { color: c.text, fontWeight: '700' }]}>{t('learn.mnSoonTitle')}</Text>
      <Text style={[Type.footnote, { color: c.textSecondary }]}>{t('learn.mnSoon')}</Text>
    </GlassCard>
  );
}

const where = async (p: string) => {
  const places = await L.whereForList(p);
  if (!places?.length) return null;
  const docs = (await loadCareSummary(p).catch(() => null))?.doctors.filter((d) => d.kind !== 'telehealth') ?? [];
  const primary = docs.find((d) => d.isPrimary) ?? docs[0];
  return { places, route: primary?.id ? `/you/doctor/${primary.id}` : '/need/doctor' };
};
/** Care near you: where everyday care for the conditions on their list usually starts. Never for an emergency. */
export function WhereForMe() {
  const c = useTheme();
  const t = useT();
  const [w] = useModel(where);
  if (!w) return null;
  return (
    <GlassCard gap={8} testID="where-for-me">
      <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>{t('learn.mnWhereTitle')}</Text>
      {w.places.map((p) => (
        <Text key={p.place} style={[Type.subheadline, { color: c.text }]}>{t(`learn.mnWhere_${p.place}` as MessageKey, { list: p.conditions.join(', ') })}</Text>
      ))}
      <Text style={[Type.footnote, { color: c.danger, fontWeight: '700' }]}>{t('learn.mnWhereSafe')}</Text>
      <GlassButton testID="where-for-me-go" title={t('learn.mnGo_doctor')} onPress={() => router.push((w.places[0].place === 'telehealth' ? '/need/doctor' : w.route) as never)} />
    </GlassCard>
  );
}

const ASK: Record<string, { go: MessageKey; route: string }> = {
  a1c_result: { go: 'learn.mnGo_lab', route: '/tools/lab-results' },
  cholesterol_result: { go: 'learn.mnGo_lab', route: '/tools/lab-results' },
  kidney_result: { go: 'learn.mnGo_lab', route: '/tools/lab-results' },
  blood_pressure: { go: 'learn.mnGo_bp', route: '/tools/meter' },
  medicine_list: { go: 'learn.mnGo_meds', route: '/you/meds' },
  condition_list: { go: 'learn.mnGo_conds', route: '/you/conditions' },
  coverage: { go: 'learn.mnGo_coverage', route: '/tools/coverage' },
  recent_visits: { go: 'learn.mnGo_visit', route: '/you/visit?quick=1' },
};
/** Questions put off, and until when (screen state: which card is hidden). */
const laterKey = (person: string) => `hsl-next-question-hidden-${person}`;
const put = async (person: string): Promise<Record<string, number>> => {
  try {
    return JSON.parse((await AsyncStorage.getItem(laterKey(person))) ?? '{}') as Record<string, number>;
  } catch {
    return {};
  }
};
const ask = async (p: string) => {
  const off = await put(p);
  return L.nextQuestion(p, { skip: new Set(Object.keys(off).filter((k) => off[k] > Date.now())) });
};
/** My Care: the one answer that would help, with the button that adds it. Either answer rests it for 30 days. */
export function NextQuestionCard() {
  const c = useTheme();
  const t = useT();
  const { active } = usePeople();
  const [q, refresh] = useModel(ask);
  const a = q ? ASK[q.factKind] : undefined;
  if (!q || !a) return null;
  const rest = async (answer: 'yes' | 'no') => {
    await AsyncStorage.setItem(laterKey(active), JSON.stringify({ ...(await put(active)), [q.factKind]: Date.now() + 30 * 86_400_000 })).catch(() => {});
    await L.answerSuggestion(active, q.source, answer).catch(() => {});
  };
  return (
    <GlassCard gap={8} padding={14} testID={`next-question-${q.factKind}`}>
      <Text style={[Type.footnote, { color: c.textSecondary, fontWeight: '700' }]}>{t('learn.mnAskTitle')}</Text>
      <Text style={[Type.headline, { color: c.text }]}>{t(`learn.mnAsk_${q.factKind}` as MessageKey)}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        <GlassButton
          testID="next-question-go"
          title={t(a.go)}
          onPress={() => {
            void rest('yes');
            router.push(a.route as never);
          }}
          style={{ flexGrow: 1 }}
        />
        <GlassButton testID="next-question-later" title={t('learn.mnLater')} variant="glass" onPress={() => void rest('no').then(refresh)} />
      </View>
    </GlassCard>
  );
}

/** The early-risk items Home also names, as the words for what to ask about (home-picks.ts EARLY). */
const EARLY_WORD: Record<string, MessageKey> = { diabetes: 'home.pickCheck_a1c', kidney_disease: 'home.pickCheck_kidney', high_blood_pressure: 'home.pickBp' };
type AskLine = { id: string; key: MessageKey; vars: Record<string, string> };
const askDoctor = async (p: string): Promise<AskLine[] | null> => {
  const [early, effects, soonAgain] = await Promise.all([
    L.earlyRiskNudges(p, { surface: 'screen' }).catch(() => null),
    L.possibleSideEffects(p, { max: 2, surface: 'screen' }).catch(() => null),
    L.repeatTooSoon(p, { surface: 'screen' }).catch(() => null),
  ]);
  const out: AskLine[] = [];
  for (const e of early ?? []) if (EARLY_WORD[e.item]) out.push({ id: `early-${e.item}`, key: 'home.pickEarly', vars: { check: EARLY_WORD[e.item] } });
  for (const x of effects ?? []) out.push({ id: `effect-${x.medicine}-${x.symptom}`, key: 'learn.askDocEffect', vars: { medicine: x.medicine, symptom: x.symptom } });
  for (const x of (soonAgain ?? []).slice(0, 2)) out.push({ id: `soon-${x.node_id}`, key: 'learn.askDocSoon', vars: { test: x.test } });
  return out.length ? out.slice(0, 5) : null;
};
/**
 * Visit prep: a quiet list of questions the person's own records suggest asking (early-risk checks, a medicine that
 * could be related to a symptom, a test repeated soon), each already behind the model's gates and plain rules.
 * Questions to ask, never a diagnosis. Nothing at all when the model has nothing to say.
 */
export function AskDoctorNotes() {
  const c = useTheme();
  const t = useT();
  const [lines] = useModel(askDoctor);
  if (!lines?.length) return null;
  return (
    <GlassCard gap={6} padding={14} testID="ask-doctor-notes">
      <Text accessibilityRole="header" style={[Type.subheadline, { color: c.text, fontWeight: '700' }]}>
        {t('learn.askDocTitle')}
      </Text>
      <Text style={[Type.footnote, { color: c.textSecondary }]}>{t('learn.askDocIntro')}</Text>
      {lines.map((l) => (
        <Text key={l.id} style={[Type.body, { color: c.text }]}>
          {'\u2022 '}
          {t(l.key, l.key === 'home.pickEarly' ? { check: t(l.vars.check as MessageKey) } : l.vars)}
        </Text>
      ))}
    </GlassCard>
  );
}

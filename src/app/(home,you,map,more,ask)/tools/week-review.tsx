import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState, type PropsWithChildren } from 'react';
import { AccessibilityInfo, Platform, ScrollView, Switch, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/calm';
import { Entrance } from '@/components/first-run';
import { PressableScale, useReduceMotion } from '@/components/glass';
import { Frost, OnScene, Scene, sceneShadow } from '@/components/scene';
import { promiseColor, ScenePill, Sparkline, useReviewT } from '@/components/weekly-ui';
import { BottomTabInset, MaxContentWidth } from '@/constants/theme';
import { useT } from '@/i18n';
import { aiReady, useAI } from '@/lib/ai';
import { onFloatScroll, useFloatSpace } from '@/lib/float-buttons';
import { success } from '@/lib/haptics';
import { useLang } from '@/lib/i18n';
import { askPermission } from '@/lib/reminders';
import { useLiveActions } from '@/components/weekly-ui';
import { ensureWeeklyChannel, fmtDate, getReview, learnEnabled, loadPrefs, markSeen, runWeeklyNow, savePrefs, setNarration, useWeekly, type StoredReview, type WeeklyPrefs } from '@/lib/weekly-run';
import { narrateReview, type Line } from '@/lib/weekly-review';

const HOURS: { hour: number; key: 'weekly.morning' | 'weekly.noon' | 'weekly.evening' }[] = [
  { hour: 9, key: 'weekly.morning' },
  { hour: 12, key: 'weekly.noon' },
  { hour: 18, key: 'weekly.evening' },
];

function Section({ title, sf, children, testID }: PropsWithChildren<{ title: string; sf: string; testID?: string }>) {
  return (
    <Frost radius={22} style={{ padding: 16, gap: 12 }}>
      <View testID={testID} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Icon sf={sf} size={18} color={OnScene.text} />
        <Text accessibilityRole="header" style={{ flex: 1, color: OnScene.text, fontSize: 19, fontWeight: '700', ...sceneShadow }}>
          {title}
        </Text>
      </View>
      {children}
    </Frost>
  );
}

function LineRow({ l, text }: { l: Line; text: string }) {
  return (
    <View style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
      <View style={{ paddingTop: 2 }}>
        <Icon sf={l.icon} size={16} color={OnScene.soft} />
      </View>
      <Text style={{ flex: 1, color: OnScene.text, fontSize: 16, lineHeight: 22, ...sceneShadow }}>{text}</Text>
    </View>
  );
}

/**
 * "Your week in health": what changed (with a sparkline for each changed result), what's ahead
 * (careful, direction only), coming up, 3–5 ranked next steps that open the real flow, wins, and what
 * the app learned this week. Night scene; Reduce Motion turns the entrances off. `?id=` shows a past week.
 */
export default function WeekReview() {
  const t = useT();
  const rt = useReviewT();
  const { lang } = useLang();
  const insets = useSafeAreaInsets();
  const floatSpace = useFloatSpace();
  const reduce = useReduceMotion();
  const ai = useAI();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const weekly = useWeekly('me');
  const [past, setPast] = useState<StoredReview | null>(null);
  const [making, setMaking] = useState(false);
  const [empty, setEmpty] = useState(false);
  const [learnOn, setLearnOn] = useState(true);
  const [prefs, setPrefs] = useState<WeeklyPrefs | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  const [notifyBlocked, setNotifyBlocked] = useState(false);
  const cheered = useRef<string | null>(null);

  useEffect(() => {
    if (id) getReview(String(id)).then(setPast).catch(() => setPast(null));
  }, [id]);
  useEffect(() => {
    learnEnabled().then(setLearnOn).catch(() => {});
    loadPrefs().then(setPrefs).catch(() => {});
  }, []);

  const shown = id ? past : weekly.latest;
  const isLatest = !!shown && shown.id === weekly.latest?.id;
  const r = shown?.review ?? null;
  const liveActions = useLiveActions(r?.actions);

  // Seen: cancel the "ready" notification. A small cheer if there are wins (no motion with Reduce Motion: haptic only).
  useEffect(() => {
    if (!shown || cheered.current === shown.id) return;
    cheered.current = shown.id;
    setNote(shown.narration);
    if (!shown.seenAt) {
      markSeen(shown.id).catch(() => {});
      if (shown.review.wins.length) success();
    }
  }, [shown]);

  const make = async () => {
    setMaking(true);
    try {
      const s = await runWeeklyNow('me');
      if (!s) setEmpty(true);
      else AccessibilityInfo.announceForAccessibility(t('weekly.title'));
    } finally {
      setMaking(false);
    }
  };

  const narrate = async () => {
    if (!shown) return;
    setWriting(true);
    try {
      const out = await narrateReview(shown.review, rt, { meds: t('ai.safetyMeds'), diagnosis: t('ai.safetyDiagnosis') }, (so) => setNote(so));
      if (out) {
        setNote(out);
        await setNarration(shown.id, out);
      }
    } catch {
      // The AI was busy or not allowed: the review itself is complete without the note.
    } finally {
      setWriting(false);
    }
  };

  const setNotify = async (p: WeeklyPrefs) => {
    if (p.notify && Platform.OS !== 'web') {
      await ensureWeeklyChannel(t('weekly.title'));
      const ok = await askPermission();
      setNotifyBlocked(!ok);
      if (!ok) p = { ...p, notify: false };
    }
    setPrefs(p);
    await savePrefs(p);
  };

  const others = (weekly.list ?? []).filter((x) => x.id !== shown?.id);

  return (
    <View style={{ flex: 1, backgroundColor: '#14121C' }}>
      <Scene kind="night" dim />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        scrollEventThrottle={32}
        onScroll={onFloatScroll}
        contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + BottomTabInset + 32 + floatSpace, gap: 14, width: '100%', maxWidth: MaxContentWidth, alignSelf: 'center' }}>
        <Entrance index={0} style={{ gap: 6 }}>
          <Text accessibilityRole="header" style={{ color: OnScene.text, fontSize: 30, fontWeight: '700', letterSpacing: -0.4, ...sceneShadow }}>
            {t('weekly.title')}
          </Text>
          {r ? (
            <Text style={{ color: OnScene.soft, fontSize: 15, ...sceneShadow }}>
              {t('weekly.period', { start: fmtDate(r.periodStart, lang), end: fmtDate(r.periodEnd, lang) })}
            </Text>
          ) : null}
        </Entrance>

        {!r ? (
          <Frost radius={22} style={{ padding: 16, gap: 12 }}>
            {weekly.list === null && !id ? null : empty ? (
              <>
                <Text style={{ color: OnScene.text, fontSize: 16, lineHeight: 22 }}>{t('weekly.emptyRecord')}</Text>
                <ScenePill label={t('weekly.emptyBtn')} onPress={() => router.push('/you' as never)} />
              </>
            ) : (
              <>
                <Text style={{ color: OnScene.text, fontSize: 16, lineHeight: 22 }}>{t('weekly.noReview')}</Text>
                <ScenePill testID="week-make" label={making ? t('weekly.making') : t('weekly.makeFirst')} onPress={() => !making && make()} />
              </>
            )}
          </Frost>
        ) : (
          <>
            {/* The big number, and the AI note on request. */}
            <Entrance index={1}>
              <Frost radius={22} style={{ padding: 16, gap: 10 }}>
                <View accessible style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
                  <Text style={{ color: OnScene.text, fontSize: 44, fontWeight: '700', letterSpacing: -0.8, ...sceneShadow }}>{r.highlight.value}</Text>
                  <Text style={{ color: OnScene.soft, fontSize: 17, flexShrink: 1, ...sceneShadow }}>{t(r.highlight.key)}</Text>
                </View>
                {note ? (
                  <View style={{ gap: 6 }}>
                    <Text style={{ color: OnScene.text, fontSize: 16, lineHeight: 23, ...sceneShadow }}>{note}</Text>
                    <Text style={{ color: OnScene.faint, fontSize: 12 }}>✨ {t('weekly.aiBy')}</Text>
                  </View>
                ) : aiReady(ai) ? (
                  <ScenePill strong={false} label={writing ? t('weekly.narrating') : t('weekly.narrate')} onPress={() => !writing && narrate()} />
                ) : null}
              </Frost>
            </Entrance>

            {liveActions.length ? (
              <Entrance index={2}>
                <Section title={t('weekly.doH')} sf="checklist" testID="week-actions">
                  {liveActions.map((a, i) => {
                    const title = rt(a.key, a.vars);
                    const sub = rt(a.sub, a.vars);
                    const button = rt(a.button, a.vars);
                    return (
                      <View key={a.id} style={{ gap: 8, paddingTop: i ? 12 : 0, borderTopWidth: i ? 1 : 0, borderTopColor: 'rgba(255,255,255,0.14)' }}>
                        <View style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
                          <View style={{ width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.12)' }}>
                            <Text style={{ color: promiseColor(a.promise), fontSize: 16, fontWeight: '800' }}>{i + 1}</Text>
                          </View>
                          <View style={{ flex: 1, gap: 3 }}>
                            <Text style={{ color: OnScene.text, fontSize: 17, fontWeight: '700', ...sceneShadow }}>{title}</Text>
                            <Text style={{ color: OnScene.soft, fontSize: 15, lineHeight: 21, ...sceneShadow }}>{sub}</Text>
                            {a.tip ? (
                              <Text style={{ color: OnScene.soft, fontSize: 14, lineHeight: 20, fontStyle: 'italic' }}>
                                {t('weekly.tipLabel')}: {t(a.tip)}
                              </Text>
                            ) : null}
                          </View>
                        </View>
                        <View style={{ paddingStart: 44 }}>
                          <ScenePill testID={`week-action-${i}`} label={button} a11y={`${button}: ${title}`} onPress={() => router.push(a.route as never)} />
                        </View>
                      </View>
                    );
                  })}
                </Section>
              </Entrance>
            ) : null}

            {r.wins.length ? (
              <Entrance index={3}>
                <Section title={t('weekly.winsH')} sf="star">
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                    {r.wins.map((w) => (
                      <View key={w.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 999, paddingVertical: 8, paddingHorizontal: 12, backgroundColor: 'rgba(157,240,190,0.18)', borderWidth: 1, borderColor: 'rgba(157,240,190,0.4)' }}>
                        <Text>{reduce ? '✓' : '🎉'}</Text>
                        <Text style={{ color: OnScene.text, fontSize: 15, fontWeight: '600', flexShrink: 1 }}>{rt(w.key, w.vars)}</Text>
                      </View>
                    ))}
                  </View>
                </Section>
              </Entrance>
            ) : null}

            <Entrance index={4}>
              <Section title={t('weekly.changedH')} sf="chart.line.uptrend.xyaxis">
                {r.changed.map((l) => (
                  <LineRow key={l.id} l={l} text={rt(l.key, l.vars)} />
                ))}
              </Section>
            </Entrance>

            {r.sparks.length ? (
              <Section title={t('weekly.trendsH')} sf="chart.line.uptrend.xyaxis">
                {r.sparks.map((s) => (
                  <Sparkline key={s.key} s={s} />
                ))}
              </Section>
            ) : null}

            {r.ahead.length ? (
              <Section title={t('weekly.aheadH')} sf="arrow.up.right">
                {r.ahead.map((l) => (
                  <LineRow key={l.id} l={l} text={rt(l.key, l.vars)} />
                ))}
                <Text style={{ color: OnScene.faint, fontSize: 13, lineHeight: 18 }}>{t('weekly.aheadNote')}</Text>
              </Section>
            ) : null}

            {r.coming.length ? (
              <Section title={t('weekly.comingH')} sf="calendar">
                {r.coming.map((c, i) => {
                  const what = rt(c.key, c.vars);
                  const when = fmtDate(c.date, lang, { month: 'short', day: 'numeric' });
                  return (
                    <PressableScale key={c.id} accessibilityRole="button" accessibilityLabel={`${when}: ${what}`} haptic="selection" onPress={() => router.push(c.route as never)}>
                      <View style={{ flexDirection: 'row', gap: 12, alignItems: 'stretch', minHeight: 44 }}>
                        <View style={{ alignItems: 'center', width: 14 }}>
                          <View style={{ width: 12, height: 12, borderRadius: 6, marginTop: 4, backgroundColor: c.kind === 'refill' ? Colorsafe.medicine : c.kind === 'test' ? Colorsafe.labs : Colorsafe.doctor }} />
                          {i < r.coming.length - 1 ? <View style={{ flex: 1, width: 2, backgroundColor: 'rgba(255,255,255,0.22)' }} /> : null}
                        </View>
                        <View style={{ flex: 1, paddingBottom: 8 }}>
                          <Text style={{ color: OnScene.faint, fontSize: 13, fontWeight: '600' }}>{when}</Text>
                          <Text style={{ color: OnScene.text, fontSize: 16, ...sceneShadow }}>{what}</Text>
                        </View>
                      </View>
                    </PressableScale>
                  );
                })}
              </Section>
            ) : null}

            <Section title={t('weekly.learnedH')} sf="sparkles">
              {!learnOn ? <Text style={{ color: OnScene.soft, fontSize: 14, lineHeight: 20 }}>{t('weekly.learnOff')}</Text> : null}
              {r.learned.length ? (
                r.learned.map((l) => (
                  <View key={l.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <Text style={{ flex: 1, color: OnScene.text, fontSize: 16, ...sceneShadow }}>{l.text}</Text>
                    <PressableScale accessibilityRole="button" accessibilityLabel={t('weekly.learnedEditA11y', { text: l.text })} haptic="selection" onPress={() => router.push(l.route as never)} style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 6 }}>
                      <Text style={{ color: OnScene.text, fontSize: 15, fontWeight: '700', textDecorationLine: 'underline' }}>{t('weekly.learnedEdit')}</Text>
                    </PressableScale>
                  </View>
                ))
              ) : (
                <Text style={{ color: OnScene.soft, fontSize: 15 }}>{t('weekly.learnedNone')}</Text>
              )}
            </Section>

            {isLatest && prefs && Platform.OS !== 'web' ? (
              <Section title={t('weekly.notifyH')} sf="bell">
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <View style={{ flex: 1, flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                    {HOURS.map((h) => (
                      <PressableScale
                        key={h.hour}
                        accessibilityRole="radio"
                        accessibilityState={{ selected: prefs.hour === h.hour, disabled: !prefs.notify }}
                        haptic="selection"
                        disabled={!prefs.notify}
                        onPress={() => setNotify({ ...prefs, hour: h.hour })}>
                        <View style={{ minHeight: 40, justifyContent: 'center', paddingHorizontal: 14, borderRadius: 999, backgroundColor: prefs.hour === h.hour ? '#FFFFFF' : 'rgba(255,255,255,0.14)', opacity: prefs.notify ? 1 : 0.5 }}>
                          <Text style={{ color: prefs.hour === h.hour ? '#1B2033' : OnScene.text, fontSize: 15, fontWeight: '600' }}>{t(h.key)}</Text>
                        </View>
                      </PressableScale>
                    ))}
                  </View>
                  <Switch accessibilityLabel={t('weekly.notifyA11y')} value={prefs.notify} onValueChange={(v) => setNotify({ ...prefs, notify: v })} />
                </View>
                {notifyBlocked ? <Text style={{ color: OnScene.soft, fontSize: 14 }}>{t('weekly.notifyNeedsOk')}</Text> : null}
              </Section>
            ) : null}

            {others.length ? (
              <Section title={t('weekly.historyH')} sf="calendar">
                {others.slice(0, 12).map((x) => (
                  <PressableScale key={x.id} accessibilityRole="button" haptic="selection" onPress={() => router.push({ pathname: '/tools/week-review', params: { id: x.id } } as never)}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 }}>
                      <Text style={{ flex: 1, color: OnScene.text, fontSize: 16 }}>{t('weekly.historyItem', { date: fmtDate(x.review.periodEnd, lang) })}</Text>
                      <Text style={{ color: OnScene.soft, fontSize: 15, fontWeight: '600' }}>
                        {x.review.highlight.value} {t(x.review.highlight.key)}
                      </Text>
                      <Icon sf="chevron.right" size={13} color={OnScene.soft} />
                    </View>
                  </PressableScale>
                ))}
              </Section>
            ) : null}

            <Text style={{ color: OnScene.faint, fontSize: 13, lineHeight: 18, textAlign: 'center', ...sceneShadow }}>{t('weekly.disclaimer')}</Text>
          </>
        )}
      </ScrollView>
    </View>
  );
}

/** Promise dot colors for the timeline (light tints that read on the dark scene). */
const Colorsafe = { doctor: '#5EEAD4', medicine: '#86EFAC', labs: '#C4B5FD' };

import { useEffect, useMemo, useState } from 'react';
import { Text, View } from 'react-native';

import { GlassCard } from '@/components/glass';
import { QuietLinks } from '@/components/quiet-links';
import { useAgeSex } from '@/components/motion-check-ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { dbAvailable } from '@/lib/db';
import { listChecks } from '@/lib/list-checks';
import { barFor, meaningKey, normFor, placeOf, sideOf, timeOf, urgentFor, usualFor, type Norm, type ReadingRow } from '@/lib/number-meaning';
import type { Subject } from '@/lib/next-steps/links';
import { useRowLinks, type RowLinks } from '@/lib/next-steps/use-row-links';
import { usePeople } from '@/lib/people';
import { vitalNumbers } from '@/lib/vital-numbers';

type T = ReturnType<typeof useT>;
/** Readings this close together came from the same check. */
const SAME_CHECK_MS = 10 * 60_000;
const tk = (k: string) => `numbers.${k}` as MessageKey;

/** "60 to 100", "under 12", "15 or more", "90/60 to 119/79". */
export function rangeText(n: Norm, t: T): string {
  const two = n.lo2 != null && n.hi2 != null;
  if (n.kind === 'under') return t(tk('under'), { hi: n.hi! });
  if (n.kind === 'atLeast') return t(tk('atLeast'), { lo: n.lo! });
  return t(tk('within'), { lo: two ? `${n.lo}/${n.lo2}` : n.lo!, hi: two ? `${n.hi}/${n.hi2}` : n.hi! });
}

/** "94 beats per minute": the number with its unit in words; the saved unit when the app has no words for it. */
export function numberInWords(r: { name: string; value_text: string; unit?: string | null }, t: T): string {
  const key = meaningKey(r.name);
  // "7/8 buzzes felt": the most possible, when the words don't already say it.
  const of = key === 'footfeel' || key === 'color' ? /^of (\d+)/.exec(r.unit ?? '')?.[1] : null;
  return key ? t(tk(`v_${key}`), { n: of ? `${r.value_text}/${of}` : r.value_text }) : `${r.value_text}${r.unit ? ` ${r.unit}` : ''}`;
}

const linkId = (r: ReadingRow) => r.id ?? r.name;

/** One reading explained: the number in words, what it measures, the usual adult range, and the person's own usual. */
function OneMeaning({ row, rows, first, links }: { row: ReadingRow; rows: ReadingRow[]; first: boolean; links: RowLinks }) {
  const c = useTheme();
  const t = useT();
  const who = useAgeSex();
  const key = meaningKey(row.name);
  if (!key) return null;
  const side = sideOf(row.name);
  const [v, v2] = vitalNumbers(row.value_text);
  const norm = normFor(key, who, row.context);
  const place = norm && v != null ? placeOf(v, v2, norm) : null;
  const usual = usualFor(row, rows);
  const urgent = v != null ? urgentFor(key, v, v2) : null;
  const guess = key === 'bpest' || key === 'spo2est';
  const isPressure = key === 'bp' || key === 'bpest';
  const bar = norm && v != null ? barFor(v, norm) : null;
  const child = who.age != null && who.age < 18;
  const body = [Type.subheadline, { color: c.text, lineHeight: 21 }];
  const tint = place === 'inRange' ? c.strong : c.modest;
  return (
    <View testID={`meaning-${key}`} style={{ gap: 6, paddingTop: first ? 0 : 12, borderTopWidth: first ? 0 : 0.5, borderTopColor: c.line }}>
      <Text style={[Type.footnote, { color: c.textSecondary, fontWeight: '700' }]}>
        {t(tk(`n_${key}`))}
        {side ? ` (${t(tk(side))})` : ''}
      </Text>
      <Text style={[Type.title3, { color: c.text }]}>{numberInWords(row, t)}</Text>
      <Text style={body}>{t(tk(`w_${key}`))}</Text>
      {bar && norm ? (
        <View accessible accessibilityLabel={`${rangeText(norm, t)}${guess ? '' : `. ${t(tk(place!))}`}`} style={{ height: 26, justifyContent: 'center' }}>
          <View style={{ height: 12, borderRadius: 6, overflow: 'hidden', backgroundColor: c.modestBg }}>
            <View style={{ position: 'absolute', left: `${bar.from * 100}%`, width: `${(bar.to - bar.from) * 100}%`, height: '100%', backgroundColor: c.strong }} />
          </View>
          <View style={{ position: 'absolute', left: `${bar.dot * 100}%`, marginStart: bar.dot > 0.95 ? -22 : bar.dot < 0.05 ? 0 : -11, width: 22, height: 22, borderRadius: 11, backgroundColor: c.text, borderWidth: 4, borderColor: c.glassFillOpaque }} />
        </View>
      ) : null}
      {bar && norm ? (
        // The numbers at the ends of the green part, so the bar has a scale.
        <View accessible={false} importantForAccessibility="no-hide-descendants" style={{ height: 18, marginTop: -4 }}>
          {norm.kind !== 'under' ? <Text style={[Type.footnote, { position: 'absolute', left: `${bar.from * 100}%`, color: c.textSecondary }]}>{isPressure ? `${norm.lo}/${norm.lo2}` : norm.lo}</Text> : null}
          {norm.kind !== 'atLeast' ? <Text style={[Type.footnote, { position: 'absolute', right: `${(1 - bar.to) * 100}%`, color: c.textSecondary }]}>{isPressure ? `${norm.hi}/${norm.hi2}` : norm.hi}</Text> : null}
        </View>
      ) : null}
      {norm ? (
        <>
          {first ? <Text style={[Type.footnote, { color: c.textSecondary }]}>{t(tk('marks'))}</Text> : null}
          <Text style={body}>
            {key === 'sugar' ? (/fasting/i.test(row.context ?? '') ? t(tk('sugarFasting'), { range: rangeText(norm, t) }) : t(tk('sugarMeal'))) : t(tk(norm.personal ? 'forYou' : norm.rest ? 'adult' : 'adultAny'), { range: rangeText(norm, t) })}{' '}
            {/* A camera guess gets no "in the usual range": that would reassure on a number that can be wrong. */}
            {guess ? null : <Text style={{ color: tint, fontWeight: '700' }}>{t(tk(place ?? 'inRange'))}</Text>}
          </Text>
        </>
      ) : child ? (
        <Text style={body}>{t(tk('child'))}</Text>
      ) : null}
      {urgent ? (
        <Text testID={`urgent-${key}`} accessibilityRole="alert" style={[body, { color: c.danger, fontWeight: '700' }]}>
          {t(tk(urgent))}
        </Text>
      ) : place && place !== 'inRange' ? (
        <Text style={[body, { fontWeight: '600' }]}>
          {guess ? t('tools.pulseEstCheck') : key === 'heart' && place === 'below' ? t('toolsb.pulseLow') : t(tk(norm!.rest || key === 'oxygen' ? 'again' : 'tell'))}
        </Text>
      ) : null}
      {/* Blood pressure has two numbers; the app's trend screens show its usual. */}
      {isPressure ? null : (
        <Text testID={`usual-${key}`} style={body}>
          {'need' in usual ? t(tk(usual.need === 1 ? 'learning1' : 'learning'), { need: usual.need }) : `${t(tk('mine'), { mid: usual.mid, lo: usual.lo, hi: usual.hi, n: usual.n })} ${t(tk(usual.change))}`}
        </Text>
      )}
      {key === 'heart' ? <Text style={[Type.footnote, { color: c.textSecondary }]}>{t(tk('test'))}</Text> : null}
      {key === 'breath' ? <Text style={[Type.footnote, { color: c.textSecondary }]}>{t(tk('testBreath'))}</Text> : null}
      {norm ? <Text style={[Type.footnote, { color: c.textSecondary }]}>{`${t(tk('goal'))} ${t(tk('source'), { s: norm.source })}`}</Text> : null}
      <QuietLinks id={linkId(row)} about={t(tk(`n_${key}`))} use={links} />
    </View>
  );
}

/**
 * "What this number means", under a check's result: the latest saved reading for each name, straight from the person's
 * record. Readings from an older check are left out (no temperature from last month under today's pulse) unless `older`.
 * `detail`: only from this kind of check, so a watch's number never shows under a check just made.
 * `refresh` changes when a new reading is saved. `card` puts it in its own card. Nothing when there is no reading yet.
 */
export function NumberMeaning({ names, refresh, card, older, detail }: { names: readonly string[]; refresh?: unknown; card?: boolean; older?: boolean; detail?: string }) {
  const c = useTheme();
  const t = useT();
  const { active } = usePeople();
  const [rows, setRows] = useState<ReadingRow[]>([]);
  useEffect(() => {
    if (!dbAvailable) return;
    let live = true;
    import('@/lib/repo')
      .then(async (repo) => [...(await repo.vitals.list(active)), ...(await listChecks(active))] as unknown as ReadingRow[])
      .then((r) => live && setRows(r))
      .catch((e) => console.warn('number-meaning: could not read the record', e));
    return () => {
      live = false;
    };
  }, [active, refresh]);
  const list = names.join('|');
  const { shown, subjects } = useMemo(() => {
    const latest = list.split('|').flatMap((n) => rows.filter((r) => r.name === n && (!detail || (r as { source_detail?: string | null }).source_detail === detail)).sort((a, b) => timeOf(b) - timeOf(a))[0] ?? []);
    const newest = Math.max(0, ...latest.map(timeOf));
    const shown = older ? latest : latest.filter((r) => newest - timeOf(r) < SAME_CHECK_MS);
    const day = (ms: number) => new Date(ms - new Date(ms).getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
    return { shown, subjects: shown.map((r): Subject => ({ kind: 'reading', id: linkId(r), name: r.name, value: r.value_text, context: r.context, date: timeOf(r) ? day(timeOf(r)) : null, newest: true, fresh: true })) };
  }, [rows, list, detail, older]);
  const links = useRowLinks(subjects);
  if (!shown.length) return null;
  const body = (
    <View testID="number-meaning" style={{ gap: 12, paddingTop: card ? 0 : 10, borderTopWidth: card ? 0 : 0.5, borderTopColor: c.line }}>
      <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
        {t(tk('title'))}
      </Text>
      {shown.map((r, i) => (
        <OneMeaning key={r.id ?? r.name} row={r} rows={rows} first={i === 0} links={links} />
      ))}
    </View>
  );
  return card ? <GlassCard>{body}</GlassCard> : body;
}

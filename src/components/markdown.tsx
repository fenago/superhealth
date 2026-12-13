import { memo, useMemo, useState, type ReactNode } from 'react';
import { Pressable, Text, View, type TextStyle } from 'react-native';

import {
  CostBars,
  describeCostBars,
  describePriceCompare,
  describeRange,
  describeTimeline,
  parseChart,
  parseCompare,
  parseFlow,
  parseRange,
  parseTimeline,
  PriceCompare,
  RangeGauge,
  StepFlow,
  Timeline,
} from '@/components/charts';
import { describePlaces, PlacesList } from '@/components/care-places';
import { openLink } from '@/components/rich-text';
import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { parsePlaces } from '@/lib/care-finder';

/**
 * Renders AI answers so they read like a friendly card, not a wall of text:
 * headings, bullets, numbered steps, tables, tip callouts, plus visual blocks the AI can draw
 * (drawn by src/components/charts.tsx; formats in docs/audits/2026-12-12/architecture.md §7):
 *   ```chart     {"title":"…","unit":"$","bars":[{"label":"…","value":1}],"best":"low"}   → bar chart
 *   ```flow      one step per line                                                       → step diagram
 *   ```compare   {"title":"…","items":[{"label":"…","low":5,"high":10}]} (alias ```prices) → price comparison
 *   ```range     {"title":"Your A1c","value":6.8,"unit":"%","usual":[4,5.6]}              → range gauge
 *   ```timeline  {"title":"…","steps":[{"when":"Today","what":"…"}]}                      → timeline
 *   ```places    {"title":"…","source":"…","items":[{"name":"…","address":"…","phone":"…","miles":2,"stars":4}]} → place cards
 */
type Block =
  | { k: 'h'; level: number; text: string }
  | { k: 'p'; text: string }
  | { k: 'li'; text: string; n?: string; indent: number }
  | { k: 'quote'; text: string }
  | { k: 'hr' }
  | { k: 'table'; rows: string[][] }
  | { k: 'fence'; lang: string; body: string; open: boolean };

export function parseBlocks(src: string): Block[] {
  const lines = src.replace(/\r/g, '').split('\n');
  const out: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push({ k: 'p', text: para.join(' ') });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const line = raw.trim();
    const fence = line.match(/^```\s*([\w-]*)/);
    if (fence) {
      flush();
      const body: string[] = [];
      let j = i + 1;
      while (j < lines.length && !lines[j].trim().startsWith('```')) body.push(lines[j++]);
      out.push({ k: 'fence', lang: fence[1].toLowerCase(), body: body.join('\n'), open: j >= lines.length });
      i = j;
      continue;
    }
    if (!line) {
      flush();
      continue;
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(line)) {
      flush();
      out.push({ k: 'hr' });
      continue;
    }
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      flush();
      out.push({ k: 'h', level: h[1].length, text: h[2].replace(/#+$/, '').trim() });
      continue;
    }
    if (line.startsWith('|')) {
      flush();
      const rows: string[][] = [];
      let j = i;
      while (j < lines.length && lines[j].trim().startsWith('|')) {
        const cells = lines[j].trim().replace(/^\||\|$/g, '').split('|').map((s) => s.trim());
        if (!cells.every((s) => /^:?-{2,}:?$/.test(s))) rows.push(cells);
        j++;
      }
      out.push({ k: 'table', rows });
      i = j - 1;
      continue;
    }
    if (line.startsWith('>')) {
      flush();
      const q = [line.replace(/^>\s?/, '')];
      while (i + 1 < lines.length && lines[i + 1].trim().startsWith('>')) q.push(lines[++i].trim().replace(/^>\s?/, ''));
      out.push({ k: 'quote', text: q.join(' ') });
      continue;
    }
    const li = raw.match(/^(\s*)([-*•+]|\d+[.)])\s+(.*)$/);
    if (li) {
      flush();
      const n = /\d/.test(li[2]) ? li[2].replace(/[.)]/, '') : undefined;
      out.push({ k: 'li', text: li[3], n, indent: Math.min(2, Math.floor(li[1].replace(/\t/g, '  ').length / 2)) });
      continue;
    }
    para.push(line);
  }
  flush();
  return out;
}

/** **bold**, *italic*, `code` and [links](url). */
function Inline({ text, style, header }: { text: string; style?: TextStyle; header?: boolean }) {
  const c = useTheme();
  const parts: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|__[^_]+__|\*[^*\s][^*]*\*|_[^_\s][^_]*_|`[^`]+`|\[[^\]]+\]\([^)]+\))/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let key = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    const t = m[0];
    if (t.startsWith('**') || t.startsWith('__')) parts.push(<Text key={key++} style={{ fontWeight: '700' }}>{t.slice(2, -2)}</Text>);
    else if (t.startsWith('`')) parts.push(<Text key={key++} style={{ fontFamily: 'Menlo', fontSize: 14, backgroundColor: c.backgroundSelected }}>{t.slice(1, -1)}</Text>);
    else if (t.startsWith('[')) {
      const lm = t.match(/^\[([^\]]+)\]\(([^)]+)\)$/)!;
      parts.push(
        <Text key={key++} accessibilityRole="link" style={{ color: c.link, textDecorationLine: 'underline' }} onPress={() => openLink(lm[2])}>
          {lm[1]}
        </Text>,
      );
    } else parts.push(<Text key={key++} style={{ fontStyle: 'italic' }}>{t.slice(1, -1)}</Text>);
    last = m.index + t.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return (
    <Text accessibilityRole={header ? 'header' : undefined} style={[{ color: c.text, fontSize: 15.5, lineHeight: 23 }, style]}>
      {parts}
    </Text>
  );
}

const VIZ = new Set(['chart', 'flow', 'compare', 'prices', 'range', 'timeline', 'places']);

/**
 * One visual block, parsed once per body (so streaming text around it doesn't redraw it).
 * Every visual has a text alternative: VoiceOver reads its label, and "Read as text" shows the
 * same words on screen (for magnifier users, copying, or anyone who prefers words).
 */
const Viz = memo(function Viz({ lang, body }: { lang: string; body: string }) {
  const c = useTheme();
  const t = useT();
  const [asText, setAsText] = useState(false);
  const { el, desc } = useMemo((): { el: ReactNode; desc: string } => {
    switch (lang) {
      case 'flow': {
        const steps = parseFlow(body);
        // The steps are already words on screen; no second copy needed.
        return { el: steps.length ? <StepFlow steps={steps} renderStep={(s) => <Inline text={s} style={{ fontSize: 14.5, lineHeight: 20 }} />} /> : null, desc: '' };
      }
      case 'chart': {
        const p = parseChart(body);
        return p ? { el: <CostBars {...p} />, desc: describeCostBars(p, t) } : { el: null, desc: '' };
      }
      case 'compare':
      case 'prices': {
        const p = parseCompare(body);
        return p ? { el: <PriceCompare {...p} />, desc: describePriceCompare(p, t) } : { el: null, desc: '' };
      }
      case 'range': {
        const p = parseRange(body);
        return p ? { el: <RangeGauge {...p} />, desc: describeRange(p, t) } : { el: null, desc: '' };
      }
      case 'timeline': {
        const p = parseTimeline(body);
        return p ? { el: <Timeline {...p} />, desc: describeTimeline(p, t) } : { el: null, desc: '' };
      }
      case 'places': {
        const p = parsePlaces(body);
        return p ? { el: <PlacesList {...p} />, desc: describePlaces(p, t) } : { el: null, desc: '' };
      }
    }
    return { el: null, desc: '' };
  }, [lang, body, t]);
  if (!el) return null;
  if (!desc) return <>{el}</>;
  return (
    <View style={{ gap: 6 }}>
      {el}
      <Pressable testID="viz-as-text" accessibilityRole="button" hitSlop={8} onPress={() => setAsText((v) => !v)} style={{ alignSelf: 'flex-start', minHeight: 32, justifyContent: 'center' }}>
        <Text style={{ color: c.link, fontSize: 13.5, fontWeight: '700' }}>{asText ? t('ai.hideText') : t('ai.readAsText')}</Text>
      </Pressable>
      {asText ? (
        <Text selectable style={{ color: c.text, fontSize: 15, lineHeight: 22 }}>
          {desc}
        </Text>
      ) : null}
    </View>
  );
});

function Table({ rows }: { rows: string[][] }) {
  const c = useTheme();
  if (!rows.length) return null;
  const cols = Math.max(...rows.map((r) => r.length));
  return (
    <View style={{ borderRadius: Radius.control, borderWidth: 0.5, borderColor: c.glassStroke, overflow: 'hidden' }}>
      {rows.map((r, i) => (
        <View key={i} style={{ flexDirection: 'row', backgroundColor: i === 0 ? c.backgroundSelected : i % 2 ? 'transparent' : c.glassFill, borderTopWidth: i ? 0.5 : 0, borderTopColor: c.glassStroke }}>
          {Array.from({ length: cols }).map((_, j) => (
            <View key={j} style={{ flex: 1, padding: 8 }}>
              <Inline text={r[j] ?? ''} style={{ fontSize: 13.5, lineHeight: 19, fontWeight: i === 0 ? '700' : '400' }} />
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}

export function Markdown({ text, busy }: { text: string; busy?: boolean }) {
  const c = useTheme();
  const t = useT();
  const blocks = parseBlocks(text);
  return (
    <View style={{ gap: 10 }}>
      {blocks.map((b, i) => {
        switch (b.k) {
          case 'h':
            return <Inline key={i} header text={b.text} style={{ fontSize: b.level <= 2 ? 19 : 17, lineHeight: b.level <= 2 ? 25 : 23, fontWeight: '800', marginTop: i ? 4 : 0 }} />;
          case 'p':
            return <Inline key={i} text={b.text} />;
          case 'li':
            return (
              <View key={i} style={{ flexDirection: 'row', gap: 8, paddingStart: b.indent * 16, marginTop: -4 }}>
                <Text style={{ color: c.primary, fontSize: 15.5, lineHeight: 23, fontWeight: '800', minWidth: b.n ? 20 : 10 }}>{b.n ? `${b.n}.` : '•'}</Text>
                <Inline text={b.text} style={{ flex: 1 }} />
              </View>
            );
          case 'quote':
            return (
              <View key={i} style={{ flexDirection: 'row', gap: 10, padding: 12, borderRadius: Radius.control, backgroundColor: c.goodBg, borderStartWidth: 4, borderStartColor: c.good }}>
                <Text accessibilityElementsHidden importantForAccessibility="no" style={{ fontSize: 16 }}>
                  💡
                </Text>
                <Inline text={b.text} style={{ flex: 1 }} />
              </View>
            );
          case 'hr':
            return <View key={i} style={{ height: 0.5, backgroundColor: c.line }} />;
          case 'table':
            return <Table key={i} rows={b.rows} />;
          case 'fence': {
            if (b.lang === 'actions' || b.lang === 'memory') return null;
            if (VIZ.has(b.lang)) {
              if (b.open && busy) return <Text key={i} style={{ color: c.textSecondary, fontSize: 13 }}>{t('charts.drawing')}</Text>;
              return <Viz key={i} lang={b.lang} body={b.body} />;
            }
            return (
              <Text key={i} selectable style={{ fontFamily: 'Menlo', fontSize: 13, color: c.text, backgroundColor: c.backgroundSelected, padding: 10, borderRadius: Radius.control }}>
                {b.body}
              </Text>
            );
          }
        }
      })}
    </View>
  );
}

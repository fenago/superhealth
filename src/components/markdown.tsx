import { Fragment, type ReactNode } from 'react';
import { Text, View, type TextStyle } from 'react-native';

import { openLink } from '@/components/rich-text';
import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

/**
 * Renders AI answers so they read like a friendly card, not a wall of text:
 * headings, bullets, numbered steps, tables, tip callouts, plus two visual blocks the AI can draw:
 *   ```chart  {"title":"…","unit":"%","bars":[{"label":"…","value":1}]}  ```  → bar chart
 *   ```flow   one step per line                                           ```  → step diagram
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
function Inline({ text, style }: { text: string; style?: TextStyle }) {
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
  return <Text style={[{ color: c.text, fontSize: 15.5, lineHeight: 23 }, style]}>{parts}</Text>;
}

type Chart = { title?: string; unit?: string; bars?: { label: string; value: number; note?: string }[] };

function BarChart({ data }: { data: Chart }) {
  const c = useTheme();
  const bars = (data.bars ?? []).filter((b) => b && typeof b.value === 'number' && isFinite(b.value));
  if (!bars.length) return null;
  const max = Math.max(...bars.map((b) => Math.abs(b.value))) || 1;
  const colors = [c.primary, c.accent, c.modest, c.skip, c.good];
  return (
    <View
      accessibilityLabel={`Chart: ${data.title ?? ''}. ${bars.map((b) => `${b.label} ${b.value}${data.unit ?? ''}`).join(', ')}`}
      style={{ gap: 10, padding: 12, borderRadius: Radius.control, backgroundColor: c.glassFill, borderWidth: 0.5, borderColor: c.glassStroke }}>
      {data.title ? <Text style={{ color: c.text, fontWeight: '700', fontSize: 15 }}>📊 {data.title}</Text> : null}
      {bars.map((b, i) => (
        <View key={i} style={{ gap: 4 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
            <Text style={{ color: c.text, fontSize: 13.5, flex: 1 }} numberOfLines={2}>
              {b.label}
            </Text>
            <Text style={{ color: c.text, fontSize: 13.5, fontWeight: '700' }}>
              {b.value}
              {data.unit ?? ''}
            </Text>
          </View>
          <View style={{ height: 12, borderRadius: 6, backgroundColor: c.backgroundSelected, overflow: 'hidden' }}>
            <View style={{ width: `${Math.max(4, (Math.abs(b.value) / max) * 100)}%`, height: '100%', borderRadius: 6, backgroundColor: colors[i % colors.length] }} />
          </View>
          {b.note ? <Text style={{ color: c.textSecondary, fontSize: 12.5 }}>{b.note}</Text> : null}
        </View>
      ))}
    </View>
  );
}

function Flow({ body }: { body: string }) {
  const c = useTheme();
  const steps = body
    .split(/\n|->|→/)
    .map((s) => s.replace(/^\s*(\d+[.)]|[-*•])\s*/, '').trim())
    .filter(Boolean);
  if (!steps.length) return null;
  return (
    <View accessibilityLabel={`Steps: ${steps.join(', then ')}`} style={{ gap: 0 }}>
      {steps.map((s, i) => (
        <Fragment key={i}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, borderRadius: Radius.control, backgroundColor: c.glassFill, borderWidth: 0.5, borderColor: c.glassStroke }}>
            <View style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: c.primary, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ color: c.onPrimary, fontWeight: '800', fontSize: 13 }}>{i + 1}</Text>
            </View>
            <Inline text={s} style={{ flex: 1, fontSize: 14.5, lineHeight: 20 }} />
          </View>
          {i < steps.length - 1 ? <Text style={{ color: c.primary, textAlign: 'center', fontSize: 16, lineHeight: 20 }}>↓</Text> : null}
        </Fragment>
      ))}
    </View>
  );
}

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
  const blocks = parseBlocks(text);
  return (
    <View style={{ gap: 10 }}>
      {blocks.map((b, i) => {
        switch (b.k) {
          case 'h':
            return <Inline key={i} text={b.text} style={{ fontSize: b.level <= 2 ? 19 : 17, lineHeight: b.level <= 2 ? 25 : 23, fontWeight: '800', marginTop: i ? 4 : 0 }} />;
          case 'p':
            return <Inline key={i} text={b.text} />;
          case 'li':
            return (
              <View key={i} style={{ flexDirection: 'row', gap: 8, paddingLeft: b.indent * 16, marginTop: -4 }}>
                <Text style={{ color: c.primary, fontSize: 15.5, lineHeight: 23, fontWeight: '800', minWidth: b.n ? 20 : 10 }}>{b.n ? `${b.n}.` : '•'}</Text>
                <Inline text={b.text} style={{ flex: 1 }} />
              </View>
            );
          case 'quote':
            return (
              <View key={i} style={{ flexDirection: 'row', gap: 10, padding: 12, borderRadius: Radius.control, backgroundColor: c.goodBg, borderLeftWidth: 4, borderLeftColor: c.good }}>
                <Text style={{ fontSize: 16 }}>💡</Text>
                <Inline text={b.text} style={{ flex: 1 }} />
              </View>
            );
          case 'hr':
            return <View key={i} style={{ height: 0.5, backgroundColor: c.line }} />;
          case 'table':
            return <Table key={i} rows={b.rows} />;
          case 'fence': {
            if (b.lang === 'actions' || b.lang === 'memory') return null;
            if (b.lang === 'chart' || b.lang === 'flow') {
              if (b.open && busy) return <Text key={i} style={{ color: c.textSecondary, fontSize: 13 }}>Drawing {b.lang === 'chart' ? 'a chart' : 'the steps'}…</Text>;
              if (b.lang === 'flow') return <Flow key={i} body={b.body} />;
              try {
                return <BarChart key={i} data={JSON.parse(b.body.slice(b.body.indexOf('{'), b.body.lastIndexOf('}') + 1))} />;
              } catch {
                return null;
              }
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

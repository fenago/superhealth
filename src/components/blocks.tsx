import { Fragment } from 'react';
import { Text, View } from 'react-native';

import { RichText } from '@/components/rich-text';
import { Card, Disclosure } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import type { Block } from '@/lib/content';
import { pickRuns, useLang } from '@/lib/i18n';

export function Blocks({ blocks }: { blocks: Block[] }) {
  return (
    <>
      {blocks.map((b, i) => (
        <BlockView key={i} b={b} />
      ))}
    </>
  );
}

function BlockView({ b }: { b: Block }) {
  const c = useTheme();
  const { lang } = useLang();
  switch (b.k) {
    case 'h':
      return (
        <RichText
          runs={b.runs}
          tr={b.tr}
          style={
            { fontSize: b.level === 2 ? 20 : b.level === 3 ? 17 : 16, fontWeight: '700', marginTop: b.level <= 3 ? 4 : 0 }
          }
        />
      );
    case 'p': {
      if (!b.runs.length) return null;
      if (b.cls === 'stamp') return <RichText runs={b.runs} tr={b.tr} style={{ color: c.textSecondary, fontSize: 13 }} />;
      if (b.cls === 'note' || b.cls === 'why' || b.cls === 'sub')
        return <RichText runs={b.runs} tr={b.tr} style={{ color: c.textSecondary, fontSize: 14.5, lineHeight: 21 }} />;
      if (b.cls === 'warnbox')
        return (
          <View style={{ borderStartWidth: 4, borderStartColor: c.danger, backgroundColor: c.dangerSoft, padding: 10, borderRadius: Radius.sm }}>
            <RichText runs={b.runs} tr={b.tr} />
          </View>
        );
      return <RichText runs={b.runs} tr={b.tr} />;
    }
    case 'pre':
      return (
        <Text selectable style={{ fontFamily: 'Menlo', fontSize: 13, color: c.text, backgroundColor: c.backgroundElement, padding: 12, borderRadius: Radius.sm }}>
          {b.text}
        </Text>
      );
    case 'list':
      return (
        <View style={{ gap: 8 }}>
          {b.items.map((it, i) => (
            <View key={i} style={{ flexDirection: 'row', gap: 8 }}>
              <Text style={{ color: c.accent, fontWeight: '700', fontSize: 15.5, lineHeight: 23, minWidth: b.ordered ? 20 : 10 }}>
                {b.ordered ? `${i + 1}.` : '•'}
              </Text>
              <View style={{ flex: 1, gap: 6 }}>
                {it.runs.length ? <RichText runs={it.runs} tr={it.children?.length ? undefined : it.tr} /> : null}
                {it.children ? <Blocks blocks={it.children} /> : null}
              </View>
            </View>
          ))}
        </View>
      );
    case 'details':
      return (
        <Disclosure
          testID={b.id ? `details-${b.id}` : undefined}
          initiallyOpen={b.open}
          tone={b.id?.startsWith('sys-') ? 'card' : 'plain'}
          title={<RichText runs={b.title} tr={b.tr} style={{ fontSize: 16, fontWeight: '700' }} />}
          sub={b.sub ? <RichText runs={b.sub.runs} tr={b.sub.tr} style={{ color: c.textSecondary, fontSize: 13.5 }} /> : undefined}>
          <Blocks blocks={b.children} />
        </Disclosure>
      );
    case 'dl':
      return (
        <View style={{ gap: 6 }}>
          {b.rows.map((r, i) => (
            <View key={i} style={{ gap: 1 }}>
              {r.dt ? <RichText runs={r.dt.runs} tr={r.dt.tr} style={{ color: c.textSecondary, fontSize: 13, fontWeight: '700' }} /> : null}
              <RichText runs={r.dd.runs} tr={r.dd.tr} />
            </View>
          ))}
        </View>
      );
    case 'table':
      // On a phone, each row becomes a small card: first cell is the title, the rest are labelled.
      return (
        <View style={{ gap: 8 }}>
          {b.rows.map((row, i) => (
            <View key={i} style={{ borderWidth: 1, borderColor: c.line, backgroundColor: c.surface, borderRadius: Radius.sm, padding: 10, gap: 4 }}>
              {row.map((cell, j) => {
                if (!cell.runs.length) return null;
                const head = b.head[j];
                if (j === 0) return <RichText key={j} runs={cell.runs} tr={cell.tr} style={{ fontWeight: '700' }} />;
                return (
                  <Fragment key={j}>
                    {head ? (
                      <Text style={{ color: c.textSecondary, fontSize: 12, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.4 }}>
                        {pickRuns(head.runs, head.tr, lang).map((r) => r.t).join('')}
                      </Text>
                    ) : null}
                    <RichText runs={cell.runs} tr={cell.tr} />
                  </Fragment>
                );
              })}
            </View>
          ))}
        </View>
      );
    case 'contact':
      return (
        <Card style={{ gap: 4, padding: 12 }}>
          <Text style={{ color: c.text, fontSize: 16, fontWeight: '700' }}>{b.title}</Text>
          {b.lines.map((l, i) => (
            <RichText key={i} runs={l.runs} tr={l.tr} style={{ color: c.textSecondary, fontSize: 14.5 }} />
          ))}
        </Card>
      );
    case 'box':
      if (b.kind === 'help')
        return (
          <View style={{ borderWidth: 2, borderColor: c.danger, backgroundColor: c.dangerSoft, borderRadius: Radius.md, padding: Spacing.three, gap: 8 }}>
            <Blocks blocks={b.children} />
          </View>
        );
      if (b.kind === 'warnbox')
        return (
          <View style={{ borderStartWidth: 4, borderStartColor: c.danger, backgroundColor: c.dangerSoft, padding: 10, borderRadius: Radius.sm, gap: 6 }}>
            <Blocks blocks={b.children} />
          </View>
        );
      if (b.kind === 'wcard')
        return (
          <Card style={{ gap: 6, padding: 12 }}>
            <Blocks blocks={b.children} />
          </Card>
        );
      return (
        <View style={{ gap: 8 }}>
          <Blocks blocks={b.children} />
        </View>
      );
  }
}

/* eslint-disable @typescript-eslint/no-require-imports */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, ActivityIndicator, ScrollView, Text, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';

import { Button } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import type { PartInfo } from '@/lib/repo';

/** At most this many parts are held and drawn at once (each is up to ~1.5 million characters). */
const WINDOW = 2;
/** One Text holds at most about this many characters (a giant Text is slow to lay out). */
const BLOCK = 8000;

type Cited = { text: string; page: number | null; start: number; end: number };

/** Which part holds character `at` of the whole text. */
const partAt = (parts: PartInfo[], at: number) => {
  for (let i = parts.length - 1; i >= 0; i--) if (at >= parts[i].start) return i;
  return 0;
};

/** Cut text into blocks of about BLOCK characters, at line ends where there are some. */
function blocks(text: string): string[] {
  const out: string[] = [];
  let s = 0;
  while (s < text.length) {
    let e = Math.min(text.length, s + BLOCK);
    if (e < text.length) {
      const nl = text.lastIndexOf('\n', e);
      if (nl > s + BLOCK / 2) e = nl + 1;
    }
    out.push(text.slice(s, e));
    s = e;
  }
  return out;
}

/**
 * The words of a long document kept in parts (repo/doc-parts.ts), read as the person scrolls: at most
 * two parts are in memory and on screen; the next one opens near the bottom (or with the button, for
 * VoiceOver), the one before with a button at the top. Opened from an answer's citation, it starts at
 * the part that holds the cited passage, highlighted, and scrolls to it.
 */
export function DocumentPartsView({
  id,
  parts,
  first,
  cited,
  note,
  bottomInset,
}: {
  id: string;
  parts: PartInfo[];
  /** Part 0's words (already loaded with the document). */
  first: string;
  cited: Cited | null;
  note?: ReactNode;
  bottomInset: number;
}) {
  const c = useTheme();
  const t = useT();
  const [win, setWin] = useState<{ lo: number; hi: number; texts: Record<number, string> } | null>(null);
  const [loading, setLoading] = useState<'before' | 'after' | null>(null);
  const busy = useRef(false);
  const scroller = useRef<{ scrollTo(o: { y: number; animated?: boolean }): void } | null>(null);
  const scrolledTo = useRef(false);

  const read = useCallback(
    async (no: number): Promise<string> => {
      if (no === 0) return first;
      try {
        const { documentPart } = require('@/lib/repo') as typeof import('@/lib/repo');
        return (await documentPart(id, no)) ?? '';
      } catch {
        return '';
      }
    },
    [id, first],
  );

  // Start at the cited part (or the first one).
  const startAt = cited ? partAt(parts, cited.start) : 0;
  useEffect(() => {
    let live = true;
    scrolledTo.current = false;
    read(startAt).then((text) => live && setWin({ lo: startAt, hi: startAt, texts: { [startAt]: text } }));
    return () => {
      live = false;
    };
  }, [read, startAt]);

  const more = useCallback(
    async (dir: 'before' | 'after') => {
      if (!win || busy.current) return;
      const no = dir === 'after' ? win.hi + 1 : win.lo - 1;
      if (no < 0 || no >= parts.length) return;
      busy.current = true;
      setLoading(dir);
      const text = await read(no);
      setWin((w) => {
        if (!w) return w;
        const texts = { ...w.texts, [no]: text };
        let { lo, hi } = w;
        if (dir === 'after') hi = no;
        else lo = no;
        // Let go of the part farthest from where the person is reading.
        while (hi - lo + 1 > WINDOW) {
          if (dir === 'after') delete texts[lo++];
          else delete texts[hi--];
        }
        return { lo, hi, texts };
      });
      setLoading(null);
      busy.current = false;
      AccessibilityInfo.announceForAccessibility(t('share.docMoreShown'));
    },
    [win, parts.length, read, t],
  );

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
    if (contentSize.height - contentOffset.y - layoutMeasurement.height < 1200) void more('after');
  };

  const textStyle = [Type.body, { color: c.text }];
  const citedLabel = cited ? `${t('share.citedPassage')}${cited.page ? ` · ${t('share.citedPage', { page: cited.page })}` : ''}` : '';
  const body: ReactNode[] = [];
  let citedShown = false;
  if (win) {
    for (let no = win.lo; no <= win.hi; no++) {
      const text = win.texts[no] ?? '';
      const p = parts[no];
      const ls = cited ? cited.start - p.start : -1;
      const le = cited ? cited.end - p.start : -1;
      const here = !!cited && ls >= 0 && le <= text.length && text.slice(ls, le) === cited.text;
      const put = (s: string, k: string) =>
        blocks(s).forEach((b, i) =>
          body.push(
            <Text key={`${k}-${i}`} testID={body.length ? undefined : 'document-text'} selectable style={textStyle}>
              {b}
            </Text>,
          ),
        );
      if (here && cited) {
        citedShown = true;
        put(text.slice(0, ls).trimEnd(), `${no}a`);
        body.push(
          <View
            key={`${no}-cited`}
            testID="document-cited"
            onLayout={(e) => {
              if (scrolledTo.current) return;
              scrolledTo.current = true;
              scroller.current?.scrollTo({ y: Math.max(0, e.nativeEvent.layout.y - 24), animated: true });
            }}
            style={{ padding: 10, borderRadius: 10, backgroundColor: c.backgroundElement, borderLeftWidth: 4, borderLeftColor: c.link, gap: 4 }}>
            <Text style={[Type.footnote, { color: c.textSecondary, fontWeight: '600' }]}>{citedLabel}</Text>
            <Text selectable style={textStyle}>
              {cited.text.trim()}
            </Text>
          </View>,
        );
        put(text.slice(le).trimStart(), `${no}b`);
      } else put(text, `${no}a`);
    }
  }

  return (
    <ScrollView
      ref={scroller as never}
      onScroll={onScroll}
      scrollEventThrottle={200}
      maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
      contentContainerStyle={{ padding: 16, paddingBottom: bottomInset + 24, gap: 10 }}>
      {note}
      {cited && win && !citedShown ? (
        <View testID="document-cited" style={{ padding: 12, borderRadius: 12, backgroundColor: c.backgroundElement, borderLeftWidth: 4, borderLeftColor: c.link, gap: 4 }}>
          <Text style={[Type.footnote, { color: c.textSecondary, fontWeight: '600' }]}>{citedLabel}</Text>
          <Text selectable style={[Type.subheadline, { color: c.text }]}>
            {cited.text.trim()}
          </Text>
        </View>
      ) : null}
      {win && win.lo > 0 ? (
        loading === 'before' ? (
          <ActivityIndicator color={c.text} accessibilityLabel={t('share.docMoreLoading')} />
        ) : (
          <Button testID="document-earlier" variant="ghost" title={t('share.docMoreBefore')} onPress={() => void more('before')} />
        )
      ) : null}
      {!win ? <ActivityIndicator color={c.text} accessibilityLabel={t('share.docLoading')} /> : null}
      {body}
      {win && win.hi < parts.length - 1 ? (
        loading === 'after' ? (
          <View accessibilityLiveRegion="polite" style={{ flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', paddingVertical: 12 }}>
            <ActivityIndicator color={c.text} />
            <Text style={[Type.subheadline, { color: c.textSecondary }]}>{t('share.docMoreLoading')}</Text>
          </View>
        ) : (
          <Button testID="document-later" variant="ghost" title={t('share.docMoreAfter')} onPress={() => void more('after')} />
        )
      ) : null}
    </ScrollView>
  );
}

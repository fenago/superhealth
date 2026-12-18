/* eslint-disable @typescript-eslint/no-require-imports */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';

import { useReduceMotion } from '@/components/glass';
import { Button } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { pageBlocks, pagesBefore, partForPage } from '@/lib/doc-pages';
import type { PartInfo } from '@/lib/repo';

/** At most this many parts are held and drawn at once (each is up to ~1.5 million characters). */
const WINDOW = 2;

type Cited = { text: string; page: number | null; start: number; end: number };

/** Which part holds character `at` of the whole text. */
const partAt = (parts: PartInfo[], at: number) => {
  for (let i = parts.length - 1; i >= 0; i--) if (at >= parts[i].start) return i;
  return 0;
};

/**
 * The words of a long document kept in parts (repo/doc-parts.ts), read as the person scrolls: at most
 * two parts are in memory and on screen; the next one opens near the bottom (or with the button, for
 * VoiceOver), the one before with a button at the top. Opened from an answer's citation, it starts at
 * the part that holds the cited passage, highlighted, and scrolls to it. A small bar on top says where
 * you are ("Page 143 of 1000", or "Part 2 of 12" for text without pages); tapping it asks for a page and
 * jumps there (that part is read alone, so still at most two parts are held).
 */
export function DocumentPartsView({
  id,
  parts,
  first,
  cited,
  fromSearch,
  note,
  bottomInset,
}: {
  id: string;
  parts: PartInfo[];
  /** Part 0's words (already loaded with the document). */
  first: string;
  cited: Cited | null;
  /** Opened from Search: the highlighted part says "Where it says this". */
  fromSearch?: boolean;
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
  const reduceMotion = useReduceMotion();
  // Where each drawn block sits (y in the scroll content) and its page/part, for "Page N of M".
  const marks = useRef(new Map<string, { y: number; page: number | null; part: number }>());
  const target = useRef<{ part: number; page: number | null } | null>(null);
  const [here, setHere] = useState<{ part: number; page: number | null }>({ part: 0, page: null });
  const [asking, setAsking] = useState(false);
  const [typed, setTyped] = useState('');
  const totalPages = parts[parts.length - 1]?.pageTo ?? null;
  const paged = totalPages != null && parts.every((p) => p.pageFrom != null);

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
    marks.current.clear();
    read(startAt).then((text) => {
      if (!live) return;
      setWin({ lo: startAt, hi: startAt, texts: { [startAt]: text } });
      setHere({ part: startAt, page: parts[startAt]?.pageFrom ?? null });
    });
    return () => {
      live = false;
    };
  }, [read, startAt, parts]);

  /** Open the part that holds page `n` (or part `n` for text without pages), alone, and scroll to it. */
  const jump = useCallback(
    async (n: number) => {
      if (busy.current) return;
      const no = paged ? partForPage(parts, n) : Math.max(0, Math.min(parts.length - 1, n - 1));
      busy.current = true;
      setLoading('after');
      const text = await read(no);
      target.current = { part: no, page: paged ? n : null };
      marks.current.clear();
      scrolledTo.current = true; // the jump decides where to be, not the citation
      setWin({ lo: no, hi: no, texts: { [no]: text } });
      setHere({ part: no, page: paged ? n : null });
      setLoading(null);
      busy.current = false;
      scroller.current?.scrollTo({ y: 0, animated: false });
    },
    [paged, parts, read],
  );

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
    // The block at the top of the screen says which page (or part) is being read.
    let top: { y: number; page: number | null; part: number } | null = null;
    for (const [k, m] of marks.current) {
      // A part let go of is no longer drawn.
      if (win && (m.part < win.lo || m.part > win.hi)) {
        marks.current.delete(k);
        continue;
      }
      if (m.y <= contentOffset.y + 40 && (!top || m.y > top.y)) top = m;
    }
    if (top && (top.part !== here.part || top.page !== here.page)) setHere({ part: top.part, page: top.page });
    if (contentSize.height - contentOffset.y - layoutMeasurement.height < 1200) void more('after');
  };


  /** A drawn block says where it is (for "Page N of M"); the first block of a jump's page scrolls into view. */
  const onBlockLayout = useCallback(
    (key: string, part: number, page: number | null, y: number) => {
      marks.current.set(key, { y, page, part });
      const tg = target.current;
      if (tg && tg.part === part && (tg.page == null || tg.page === page)) {
        target.current = null;
        scroller.current?.scrollTo({ y: Math.max(0, y - 8), animated: !reduceMotion });
      }
    },
    [reduceMotion],
  );

  const textStyle = [Type.body, { color: c.text }];
  const citedLabel = cited ? `${t(fromSearch ? 'share.foundPassage' : 'share.citedPassage')}${cited.page ? ` · ${t('share.citedPage', { page: cited.page })}` : ''}` : '';
  const body: ReactNode[] = [];
  let citedShown = false;
  if (win) {
    for (let no = win.lo; no <= win.hi; no++) {
      const text = win.texts[no] ?? '';
      const p = parts[no];
      const ls = cited ? cited.start - p.start : -1;
      const le = cited ? cited.end - p.start : -1;
      const isCited = !!cited && ls >= 0 && le <= text.length && text.slice(ls, le) === cited.text;
      const first = paged ? p.pageFrom : null;
      const put = (s: string, k: string, page: number | null) =>
        pageBlocks(s, page).forEach((b, i) =>
          body.push(
            <Text
              key={`${k}-${i}`}
              testID={body.length ? undefined : 'document-text'}
              selectable
              style={textStyle}
              // eslint-disable-next-line react-hooks/refs -- runs on layout (an event), never during render
              onLayout={(e) => onBlockLayout(`${k}-${i}`, no, b.page, e.nativeEvent.layout.y)}>
              {b.text}
            </Text>,
          ),
        );
      if (isCited && cited) {
        citedShown = true;
        put(text.slice(0, ls).trimEnd(), `${no}a`, first);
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
        put(text.slice(le).trimStart(), `${no}b`, first == null ? null : first + pagesBefore(text, le));
      } else put(text, `${no}a`, first);
    }
  }

  const where = paged ? t('share.docPageOf', { page: here.page ?? 1, total: totalPages ?? 1 }) : t('share.docPartOf', { part: here.part + 1, total: parts.length });
  const max = paged ? (totalPages ?? 1) : parts.length;
  const n = parseInt(typed, 10);
  const valid = Number.isFinite(n) && n >= 1 && n <= max;
  const go = () => {
    if (!valid) return;
    setAsking(false);
    setTyped('');
    void jump(n);
  };

  return (
    <View style={{ flex: 1 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: c.backgroundSelected }}>
        <Pressable
          testID="document-goto"
          accessibilityRole="button"
          accessibilityLabel={`${where}. ${paged ? t('share.docGoTo') : t('share.docGoToPart')}`}
          accessibilityHint={t('share.docGoHint')}
          onPress={() => setAsking(true)}
          hitSlop={6}
          style={({ pressed }) => ({ minHeight: 44, paddingHorizontal: 14, borderRadius: 22, justifyContent: 'center', backgroundColor: c.backgroundElement, opacity: pressed ? 0.7 : 1 })}>
          <Text style={[Type.subheadline, { color: c.link, fontWeight: '600' }]}>{`${where}  ▾`}</Text>
        </Pressable>
      </View>
      <Modal visible={asking} transparent animationType={reduceMotion ? 'none' : 'fade'} onRequestClose={() => setAsking(false)} statusBarTranslucent>
        {/* 'padding' on both: Android apps are edge-to-edge, so the window no longer resizes for the keyboard. */}
        <KeyboardAvoidingView behavior="padding" style={{ flex: 1, justifyContent: 'center', padding: 24, backgroundColor: 'rgba(0,0,0,0.45)' }}>
          <View accessibilityViewIsModal style={{ backgroundColor: c.background, borderRadius: 16, padding: 20, gap: 12 }}>
            <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
              {paged ? t('share.docGoTo') : t('share.docGoToPart')}
            </Text>
            <Text style={[Type.subheadline, { color: c.textSecondary }]}>{t(paged ? 'share.docPagePrompt' : 'share.docPartPrompt', { total: max })}</Text>
            <TextInput
              testID="document-goto-input"
              value={typed}
              onChangeText={(v) => setTyped(v.replace(/[^0-9]/g, ''))}
              keyboardType="number-pad"
              returnKeyType="go"
              onSubmitEditing={go}
              autoFocus
              maxLength={6}
              accessibilityLabel={t(paged ? 'share.docPagePrompt' : 'share.docPartPrompt', { total: max })}
              placeholder={String(paged ? (here.page ?? 1) : here.part + 1)}
              placeholderTextColor={c.textSecondary}
              style={[Type.title3, { color: c.text, borderWidth: 1, borderColor: c.backgroundSelected, borderRadius: 10, paddingHorizontal: 12, minHeight: 48 }]}
            />
            {typed && !valid ? <Text style={[Type.footnote, { color: c.danger }]}>{t('share.docGoBad', { total: max })}</Text> : null}
            <Button testID="document-goto-go" title={t('share.docGo')} onPress={go} />
            <Button testID="document-goto-cancel" variant="ghost" title={t('share.cancel')} onPress={() => setAsking(false)} />
          </View>
        </KeyboardAvoidingView>
      </Modal>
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
    </View>
  );
}

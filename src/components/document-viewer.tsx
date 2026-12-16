/* eslint-disable @typescript-eslint/no-require-imports */
import { Stack } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Platform, Pressable, ScrollView, Share, Text, View } from 'react-native';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DocumentPartsView } from '@/components/document-parts-view';
import { PdfView, pdfSupported } from '@/components/pdf-view';
import { ZoomImage } from '@/components/zoom-image';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { documentTextFile, loadViewDoc, type ViewDoc } from '@/lib/open-document';
import { kbPassage } from '@/lib/kb/phone';

type Phase = { k: 'loading'; pct?: number } | { k: 'ready' } | { k: 'failed'; why: 'gone' | 'broken' | 'update' };

/**
 * Full-screen, in-app view of a saved document: every page of a PDF (scroll, pinch, double-tap), a
 * photo (pinch, drag, double-tap), or the saved words (TXT, JSON, DOCX text, email). It reads only
 * from the phone. The share button in the header is optional (send or print a copy), never the way
 * to look at it. Always says what's happening: opening (with %), the page count, or why it failed.
 * Opened from an answer's citation (`passage`), it shows the part the answer came from, highlighted,
 * with its page; in saved words it scrolls to that part. Opened from Search (`fromSearch`), the same part
 * is labeled "Where it says this".
 */
export function DocumentViewer({ id, uri, mime, title, passage, fromSearch }: { id: string; uri?: string; mime?: string; title?: string; passage?: string; fromSearch?: boolean }) {
  const c = useTheme();
  const t = useT();
  const insets = useSafeAreaInsets();
  const [doc, setDoc] = useState<ViewDoc | null>(null);
  const [phase, setPhase] = useState<Phase>({ k: 'loading' });
  const [pages, setPages] = useState<{ page: number; total: number } | null>(null);
  const [cited, setCited] = useState<{ text: string; page: number | null; start: number; end: number } | null>(null);
  const scroller = useRef<{ scrollTo(o: { y: number; animated?: boolean }): void } | null>(null);

  useEffect(() => {
    let live = true;
    if (passage) kbPassage(passage).then((p) => live && p && p.source === `documents:${id}` && setCited(p));
    return () => {
      live = false;
    };
  }, [passage, id]);

  useEffect(() => {
    let live = true;
    loadViewDoc(id, { uri, mime, title }).then((d) => {
      if (!live) return;
      setDoc(d);
      if (d.shape === 'pdf' && d.uri && !pdfSupported()) setPhase({ k: 'failed', why: 'update' });
      else if (d.shape === 'pdf' && d.uri) setPhase({ k: 'loading' });
      else if (d.shape === 'image' && d.uri) setPhase({ k: 'loading' });
      else if (d.text) setPhase({ k: 'ready' });
      else setPhase({ k: 'failed', why: d.missing || !d.uri ? 'gone' : 'broken' });
    });
    return () => {
      live = false;
    };
  }, [id, uri, mime, title]);

  // Say the result out loud for screen readers.
  useEffect(() => {
    if (phase.k === 'failed') AccessibilityInfo.announceForAccessibility(t(phase.why === 'gone' ? 'share.docGone' : phase.why === 'update' ? 'share.docNeedsUpdate' : 'share.docBroken'));
  }, [phase, t]);

  const name = doc?.title || title || t('share.docTitle');
  const canShare = !!doc && (!!doc.uri || !!doc.text);
  const share = async () => {
    if (!doc) return;
    try {
      if (doc.uri) {
        const Sharing = require('expo-sharing') as typeof import('expo-sharing');
        if (await Sharing.isAvailableAsync()) {
          await Sharing.shareAsync(doc.uri, { mimeType: doc.mime ?? undefined, dialogTitle: name });
          return;
        }
      }
      if (doc.parts && doc.text) {
        // A long document: all of its words, as a text file written part by part.
        const Sharing = require('expo-sharing') as typeof import('expo-sharing');
        const file = await documentTextFile(id, name);
        if (file && (await Sharing.isAvailableAsync())) {
          await Sharing.shareAsync(file, { mimeType: 'text/plain', UTI: 'public.plain-text', dialogTitle: name });
          return;
        }
      }
      if (doc.text) await Share.share({ message: doc.text, title: name });
    } catch (e) {
      console.warn('share document', e);
    }
  };

  const failed = (why: 'gone' | 'broken' | 'update') => setPhase({ k: 'failed', why });
  const showFile = !!doc?.uri && phase.k !== 'failed' && (doc.shape === 'pdf' || doc.shape === 'image');
  const headerHeight = useHeaderHeight();
  const showText = !!doc && !showFile && !!doc.text;
  const parted = showText && !!doc?.parts;

  return (
    // The iOS header is see-through, so start below it; otherwise the top lines sit hidden under the title.
    <View style={{ flex: 1, backgroundColor: c.background, paddingTop: Platform.OS === 'ios' ? headerHeight : 0 }} testID="document-viewer">
      <Stack.Screen
        options={{
          title: name,
          headerRight: canShare
            ? () => (
                <Pressable
                  testID="document-share"
                  accessibilityRole="button"
                  accessibilityLabel={t('share.share')}
                  accessibilityHint={t('share.docShareHint')}
                  onPress={share}
                  hitSlop={8}
                  style={{ minHeight: 44, minWidth: 44, paddingHorizontal: 8, alignItems: 'center', justifyContent: 'center' }}>
                  <Text style={[Type.headline, { color: c.link }]}>{t('share.share')}</Text>
                </Pressable>
              )
            : () => null,
        }}
      />

      {cited && !parted && !(showText && doc?.text?.slice(cited.start, cited.end) === cited.text) ? (
        <View testID="document-cited" style={{ margin: 12, marginBottom: 0, padding: 12, borderRadius: 12, backgroundColor: c.backgroundElement, borderLeftWidth: 4, borderLeftColor: c.link, gap: 4, maxHeight: 220 }}>
          <Text style={[Type.footnote, { color: c.textSecondary, fontWeight: '600' }]}>
            {t(fromSearch ? 'share.foundPassage' : 'share.citedPassage')}
            {cited.page ? ` · ${t('share.citedPage', { page: cited.page })}` : ''}
          </Text>
          <ScrollView>
            <Text selectable style={[Type.subheadline, { color: c.text }]}>
              {cited.text.trim()}
            </Text>
          </ScrollView>
        </View>
      ) : null}

      {showFile && doc?.uri ? (
        <View style={{ flex: 1 }}>
          {doc.shape === 'pdf' ? (
            <PdfView
              testID="document-pdf"
              uri={doc.uri}
              background={c.background}
              onProgress={(pct) => setPhase((p) => (p.k === 'loading' ? { k: 'loading', pct } : p))}
              onReady={(n) => {
                setPhase({ k: 'ready' });
                if (n > 0) setPages({ page: 1, total: n });
              }}
              onPage={(page, total) => setPages({ page, total })}
              onError={() => failed('broken')}
            />
          ) : (
            <ZoomImage testID="document-image" uri={doc.uri} label={name} onLoad={() => setPhase({ k: 'ready' })} onError={() => failed('broken')} />
          )}
        </View>
      ) : null}

      {parted && doc?.parts && doc.text ? (
        <DocumentPartsView
          id={id}
          parts={doc.parts}
          first={doc.text}
          cited={cited}
          fromSearch={fromSearch}
          bottomInset={insets.bottom}
          note={doc.shape !== 'text' ? <Text style={[Type.footnote, { color: c.textSecondary }]}>{doc.missing ? t('share.docGone') + ' ' : ''}{t('share.docTextOnly')}</Text> : null}
        />
      ) : showText ? (
        <ScrollView ref={scroller as never} contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 24, gap: 10 }}>
          {doc?.shape !== 'text' ? <Text style={[Type.footnote, { color: c.textSecondary }]}>{doc?.missing ? t('share.docGone') + ' ' : ''}{t('share.docTextOnly')}</Text> : null}
          {cited && doc?.text?.slice(cited.start, cited.end) === cited.text ? (
            <>
              <Text testID="document-text" selectable style={[Type.body, { color: c.text }]}>
                {doc.text.slice(0, cited.start).trimEnd()}
              </Text>
              <View
                testID="document-cited"
                onLayout={(e) => scroller.current?.scrollTo({ y: Math.max(0, e.nativeEvent.layout.y - 24), animated: true })}
                style={{ padding: 10, borderRadius: 10, backgroundColor: c.backgroundElement, borderLeftWidth: 4, borderLeftColor: c.link, gap: 4 }}>
                <Text style={[Type.footnote, { color: c.textSecondary, fontWeight: '600' }]}>
                  {t(fromSearch ? 'share.foundPassage' : 'share.citedPassage')}
                  {cited.page ? ` · ${t('share.citedPage', { page: cited.page })}` : ''}
                </Text>
                <Text selectable style={[Type.body, { color: c.text }]}>
                  {cited.text.trim()}
                </Text>
              </View>
              <Text selectable style={[Type.body, { color: c.text }]}>
                {doc.text.slice(cited.end).trimStart()}
              </Text>
            </>
          ) : (
            <Text testID="document-text" selectable style={[Type.body, { color: c.text }]}>
              {doc?.text}
            </Text>
          )}
        </ScrollView>
      ) : null}

      {phase.k === 'loading' ? (
        <View
          pointerEvents="none"
          accessibilityLiveRegion="polite"
          style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', gap: 12 }}>
          <ActivityIndicator color={c.text} />
          <Text style={[Type.subheadline, { color: c.textSecondary }]}>
            {phase.pct != null && phase.pct > 0 && phase.pct < 100 ? t('share.docLoadingPct', { pct: phase.pct }) : t('share.docLoading')}
          </Text>
        </View>
      ) : null}

      {phase.k === 'failed' && !showText ? (
        <View testID="document-failed" accessibilityLiveRegion="polite" style={{ flex: 1, padding: 24, justifyContent: 'center', gap: 12 }}>
          <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>
            {name}
          </Text>
          <Text style={[Type.body, { color: c.text }]}>
            {t(phase.why === 'gone' ? 'share.docGone' : phase.why === 'update' ? 'share.docNeedsUpdate' : 'share.docBroken')}
          </Text>
          {canShare && phase.why !== 'gone' ? <Text style={[Type.footnote, { color: c.textSecondary }]}>{t('share.docShareHint')}</Text> : null}
        </View>
      ) : null}

      {/* Footer: where you are in the PDF, how to zoom, and that it stays on the phone. */}
      {showFile && phase.k === 'ready' ? (
        <View style={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: insets.bottom + 8, gap: 2, borderTopWidth: 0.5, borderTopColor: c.line, backgroundColor: c.background }}>
          {pages ? (
            <Text accessibilityLiveRegion="polite" style={[Type.subheadline, { color: c.text, fontWeight: '600' }]}>
              {t('share.docPages', { page: pages.page, total: pages.total })}
            </Text>
          ) : null}
          <Text style={[Type.footnote, { color: c.textSecondary }]}>
            {t('share.docZoom')} {t('share.docOnPhone')}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

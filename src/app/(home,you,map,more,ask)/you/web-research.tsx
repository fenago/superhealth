import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, Switch, Text, TextInput, View } from 'react-native';

import { ActionPill, ChoiceChip } from '@/components/care-ui';
import { GlassButton, GlassCard } from '@/components/glass';
import { Markdown } from '@/components/markdown';
import { openLink } from '@/components/rich-text';
import { Screen } from '@/components/ui';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import {
  AGENT_MAX_CREDITS,
  agentAnswer,
  CRAWL_DEFAULT,
  CRAWL_MAX,
  fcAgent,
  fcCrawl,
  fcMap,
  fcScrape,
  fcSearch,
  FirecrawlError,
  normalizeUrl,
  type FcReason,
  type PageText,
  type WebHit,
} from '@/lib/firecrawl';
import { hasPremiumSearch, SearchError } from '@/lib/search';

/**
 * More → Premium search → Web research: anything the person wants, with their own Firecrawl key.
 * Only what they type is sent; nothing from their record. Results are shown, never saved.
 */
type Mode = 'search' | 'scrape' | 'map' | 'crawl' | 'agent';
const MODES: Mode[] = ['search', 'scrape', 'map', 'crawl', 'agent'];
const URL_MODES = new Set<Mode>(['scrape', 'map', 'crawl']);

type Result =
  | { k: 'hits'; hits: WebHit[]; credits?: number }
  | { k: 'page'; page: PageText }
  | { k: 'links'; hits: WebHit[] }
  | { k: 'pages'; pages: PageText[]; credits?: number }
  | { k: 'agent'; text: string; sources: string[]; credits?: number };

const ERR: Record<FcReason, string> = {
  'no-key': 'err_noKey',
  'bad-key': 'err_badKey',
  credits: 'err_credits',
  rate: 'err_rate',
  timeout: 'err_timeout',
  network: 'err_network',
  'bad-url': 'err_badUrl',
  failed: 'err_failed',
  other: 'err_other',
};

export default function WebResearch() {
  const c = useTheme();
  const t = useT();
  const [hasKey, setHasKey] = useState<boolean | null>(null);
  const [mode, setMode] = useState<Mode>('search');
  const [input, setInput] = useState('');
  const [readPages, setReadPages] = useState(false);
  const [limit, setLimit] = useState(CRAWL_DEFAULT);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [result, setResult] = useState<Result | null>(null);
  const ctl = useRef<AbortController | null>(null);

  useEffect(() => {
    hasPremiumSearch().then(setHasKey);
    return () => ctl.current?.abort();
  }, []);

  const pick = (m: Mode) => {
    if (busy) return;
    setMode(m);
    setResult(null);
    setError('');
  };

  const run = async () => {
    const text = input.trim();
    if (!text || busy) return;
    setError('');
    setResult(null);
    let url = '';
    if (URL_MODES.has(mode)) {
      const u = normalizeUrl(text);
      if (!u) return setError(t('webres.err_badUrl'));
      url = u;
    }
    const a = new AbortController();
    ctl.current = a;
    try {
      if (mode === 'search') {
        setBusy(t('webres.busy_search'));
        const r = await fcSearch(text, readPages, a.signal);
        setResult({ k: 'hits', hits: r.hits, credits: r.creditsUsed });
      } else if (mode === 'scrape') {
        setBusy(t('webres.busy_scrape'));
        setResult({ k: 'page', page: await fcScrape(url, a.signal) });
      } else if (mode === 'map') {
        setBusy(t('webres.busy_map'));
        setResult({ k: 'links', hits: await fcMap(url, undefined, a.signal) });
      } else if (mode === 'crawl') {
        setBusy(t('webres.busy_crawlStart'));
        const s = await fcCrawl(url, limit, (p) => setBusy(t('webres.busy_crawl', { done: p.completed, total: Math.max(p.total, p.completed) })), a.signal);
        setResult({ k: 'pages', pages: s.pages, credits: s.creditsUsed });
      } else {
        setBusy(t('webres.busy_agentStart'));
        const s = await fcAgent(text, (_s, seconds) => setBusy(t('webres.busy_agent', { seconds })), a.signal);
        const ans = agentAnswer(s.data);
        setResult({ k: 'agent', text: ans.text, sources: ans.sources, credits: s.creditsUsed });
      }
    } catch (e) {
      if (a.signal.aborted) setError(t('webres.cancelled'));
      else {
        const reason: FcReason = e instanceof FirecrawlError ? e.reason : e instanceof SearchError ? e.code : 'other';
        setError(t(`webres.${ERR[reason]}` as MessageKey));
        if (reason === 'no-key') setHasKey(false);
      }
    } finally {
      if (ctl.current === a) ctl.current = null;
      setBusy('');
    }
  };

  const count = !result ? 0 : result.k === 'hits' || result.k === 'links' ? result.hits.length : result.k === 'pages' ? result.pages.length : 1;
  const credits = result && 'credits' in result ? result.credits : undefined;
  const doneLine = !result
    ? ''
    : count === 0
      ? t('webres.none')
      : result.k === 'hits'
        ? t('webres.found', { count })
        : result.k === 'links'
          ? t('webres.links', { count })
          : result.k === 'pages'
            ? t('webres.pages', { count })
            : result.k === 'page'
              ? t('webres.pages', { count: 1 })
              : t('webres.agentDone');

  const field = { borderWidth: 0.5, borderColor: c.glassStroke, backgroundColor: c.glassFill, borderRadius: Radius.control, paddingHorizontal: 14, paddingVertical: 12, fontSize: 17, color: c.text } as const;

  return (
    <Screen noTopInset>
      <GlassCard key="privacy" gap={6} testID="wr-privacy">
        <Text style={[Type.subheadline, { color: c.text }]}>{t('webres.privacy')}</Text>
      </GlassCard>

      {hasKey === false ? (
        <GlassCard key="nokey" gap={10}>
          <Text style={[Type.body, { color: c.text }]}>{t('webres.needKey')}</Text>
          <GlassButton testID="wr-setup" title={t('webres.setUp')} onPress={() => router.push('/you/premium-search' as never)} />
        </GlassCard>
      ) : null}

      <View key="modes" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {MODES.map((m) => (
          <ChoiceChip key={m} testID={`wr-mode-${m}`} label={t(`webres.mode_${m}` as MessageKey)} selected={mode === m} onPress={() => pick(m)} />
        ))}
      </View>

      <GlassCard key="form" gap={10}>
        <Text style={[Type.subheadline, { color: c.textSecondary }]}>{t(`webres.help_${mode}` as MessageKey)}</Text>
        <TextInput
          testID="wr-input"
          value={input}
          onChangeText={setInput}
          placeholder={t(mode === 'search' ? 'webres.ph_search' : mode === 'agent' ? 'webres.ph_agent' : 'webres.ph_url')}
          placeholderTextColor={c.textSecondary}
          accessibilityLabel={t(`webres.help_${mode}` as MessageKey)}
          autoCapitalize={URL_MODES.has(mode) ? 'none' : 'sentences'}
          autoCorrect={!URL_MODES.has(mode)}
          keyboardType={URL_MODES.has(mode) ? 'url' : 'default'}
          multiline={mode === 'agent'}
          returnKeyType={mode === 'agent' ? 'default' : 'go'}
          onSubmitEditing={mode === 'agent' ? undefined : run}
          editable={!busy}
          style={[field, mode === 'agent' ? { minHeight: 96, textAlignVertical: 'top' } : null]}
        />
        {mode === 'search' ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Text style={[Type.subheadline, { color: c.text, flex: 1 }]}>{t('webres.readPages')}</Text>
            <Switch testID="wr-read-pages" value={readPages} onValueChange={setReadPages} accessibilityLabel={t('webres.readPages')} disabled={!!busy} />
          </View>
        ) : null}
        {mode === 'crawl' ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <Text style={[Type.subheadline, { color: c.text, flex: 1, minWidth: 140 }]} accessibilityLiveRegion="polite">
              {t('webres.pageLimit', { count: limit })}
            </Text>
            <ActionPill label="−" a11y={t('webres.fewer')} onPress={() => setLimit((n) => Math.max(1, n - (n > 10 ? 10 : 1)))} />
            <ActionPill label="+" a11y={t('webres.more')} onPress={() => setLimit((n) => Math.min(CRAWL_MAX, n + (n >= 10 ? 10 : 1)))} />
          </View>
        ) : null}
        {mode === 'agent' ? <Text style={[Type.footnote, { color: c.textSecondary }]}>{t('webres.agentWarn', { credits: AGENT_MAX_CREDITS })}</Text> : null}
        {busy ? (
          <GlassButton testID="wr-cancel" title={t('webres.cancel')} variant="glass" onPress={() => ctl.current?.abort()} />
        ) : (
          <GlassButton testID="wr-go" title={mode === 'agent' ? t('webres.agentStart') : t('webres.go')} disabled={!input.trim() || hasKey === false} onPress={run} />
        )}
        {busy || error || doneLine ? (
          <Text testID="wr-status" accessibilityLiveRegion="polite" style={[Type.subheadline, { color: error ? c.danger : c.text }]}>
            {busy || error || doneLine}
          </Text>
        ) : null}
        {credits !== undefined ? <Text style={[Type.footnote, { color: c.textSecondary }]}>{t('webres.credits', { count: credits })}</Text> : null}
        {result ? <Text style={[Type.footnote, { color: c.textSecondary }]}>{t('webres.notSaved')}</Text> : null}
      </GlassCard>

      {result?.k === 'hits' || result?.k === 'links'
        ? result.hits.map((h, i) => (
            <Hit
              key={`${h.url}-${i}`}
              hit={h}
              onRead={
                result.k === 'links'
                  ? () => {
                      setMode('scrape');
                      setInput(h.url);
                      setResult(null);
                    }
                  : undefined
              }
            />
          ))
        : null}
      {result?.k === 'page' ? <PageCard key="page" page={result.page} open /> : null}
      {result?.k === 'pages' ? result.pages.map((p, i) => <PageCard key={`${p.url}-${i}`} page={p} />) : null}
      {result?.k === 'agent' ? (
        <GlassCard key="agent" gap={10}>
          <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
            {t('webres.answer')}
          </Text>
          <Markdown text={result.text || t('webres.none')} />
          {result.sources.length ? (
            <>
              <Text accessibilityRole="header" style={[Type.subheadline, { color: c.text, fontWeight: '700' }]}>
                {t('webres.sources')}
              </Text>
              {result.sources.map((u) => (
                <Text key={u} accessibilityRole="link" onPress={() => openLink(u)} style={[Type.footnote, { color: c.link, paddingVertical: 6 }]}>
                  {u}
                </Text>
              ))}
            </>
          ) : null}
        </GlassCard>
      ) : null}
    </Screen>
  );
}

function Hit({ hit, onRead }: { hit: WebHit; onRead?: () => void }) {
  const c = useTheme();
  const t = useT();
  const [show, setShow] = useState(false);
  return (
    <GlassCard gap={6}>
      <Pressable accessibilityRole="link" accessibilityHint={t('webres.openBrowser')} onPress={() => openLink(hit.url)}>
        <Text style={[Type.headline, { color: c.text }]}>{hit.title || hit.url}</Text>
        <Text numberOfLines={1} style={[Type.footnote, { color: c.link }]}>
          {hit.url}
        </Text>
      </Pressable>
      {hit.description ? <Text style={[Type.subheadline, { color: c.textSecondary }]}>{hit.description}</Text> : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <ActionPill label={t('webres.openBrowser')} onPress={() => openLink(hit.url)} />
        {hit.markdown ? <ActionPill label={show ? t('webres.hideText') : t('webres.showText')} onPress={() => setShow((s) => !s)} /> : null}
        {onRead ? <ActionPill label={t('webres.readHere')} onPress={onRead} /> : null}
      </View>
      {show && hit.markdown ? <Markdown text={hit.markdown} /> : null}
    </GlassCard>
  );
}

function PageCard({ page, open }: { page: PageText; open?: boolean }) {
  const c = useTheme();
  const t = useT();
  const [show, setShow] = useState(!!open);
  return (
    <GlassCard gap={8}>
      <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
        {page.title || page.url}
      </Text>
      <Text numberOfLines={1} style={[Type.footnote, { color: c.textSecondary }]}>
        {page.url}
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {page.url ? <ActionPill label={t('webres.openBrowser')} onPress={() => openLink(page.url)} /> : null}
        <ActionPill label={show ? t('webres.hideText') : t('webres.showText')} onPress={() => setShow((s) => !s)} />
      </View>
      {show ? <Markdown text={page.markdown} /> : null}
    </GlassCard>
  );
}

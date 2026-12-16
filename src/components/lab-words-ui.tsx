import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';

import { GlassButton } from '@/components/glass';
import { openLink } from '@/components/rich-text';
import { Muted } from '@/components/ui';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { fmtDate } from '@/lib/format';
import { useLang } from '@/lib/i18n';
import { explainCached, explainCode, isSensitiveCode, pageLang, shortSummary, suggest, type Code, type MedlineResult, type SuggestKind, type Suggestion } from '@/lib/lab-words';

/**
 * Lab and prevention words on screen (Labs promise):
 * - <MedlineExplain code={{ system: 'loinc', code: '4548-4' }} />: MedlinePlus plain words for a test or
 *   condition, in English or Spanish, with the source and date. A private test (HIV, STI, pregnancy,
 *   drug screen) is never looked up online (its code never goes in a web address): it shows the app's
 *   built-in words (`builtIn`, from data/lab-catalog.ts) instead. Everything else loads on its own. Saved forever.
 * - <CodeSuggest kind="condition" text={typed} onPick={…} />: NLM autocomplete under a profile field.
 */

export function MedlineExplain({ code, sensitive, builtIn, testID }: { code: Code | null; sensitive?: boolean; builtIn?: string; testID?: string }) {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const privateCode = !!sensitive || isSensitiveCode(code);
  const key = code ? `${code.system}:${code.code}:${pageLang(lang)}` : '';
  // State belongs to one code and language: another key reads as "not looked up yet".
  const [s, setS] = useState<{ key: string; res: MedlineResult | null; state: 'idle' | 'loading' | 'done' | 'offline' }>({ key: '', res: null, state: 'idle' });
  const { res, state } = s.key === key ? s : { res: null, state: 'idle' as const };

  const fetchNow = (alive: () => boolean) => {
    // A private code is never sent anywhere.
    if (!code || privateCode) return;
    explainCode(code, lang)
      .then((r) => alive() && setS({ key, res: r, state: 'done' }))
      .catch(() => alive() && setS({ key, res: null, state: 'offline' }));
  };
  const load = () => {
    setS({ key, res: null, state: 'loading' });
    fetchNow(() => true);
  };

  useEffect(() => {
    let on = true;
    if (!code) return;
    explainCached(code, lang)
      .then((r) => {
        if (!on) return;
        if (r) setS({ key, res: r, state: 'done' });
        else if (!privateCode) {
          setS({ key, res: null, state: 'loading' });
          fetchNow(() => on);
        }
      })
      .catch(() => {});
    return () => {
      on = false;
    };
    // `key` covers the code and language.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, privateCode]);

  if (!code) return null;
  const dateOf = (iso: string) => fmtDate(`${iso}T12:00:00`, lang);
  const english = pageLang(lang) === 'en' && !/^en\b/i.test(lang);

  return (
    <View style={{ gap: 8, paddingTop: 4 }} testID={testID}>
      <Text accessibilityRole="header" style={[Type.footnote, { color: c.textSecondary, fontWeight: '700' }]}>
        {t('labwords.mlTitle')}
      </Text>
      {state === 'idle' && privateCode ? (
        <View style={{ gap: 4 }} testID={testID ? `${testID}-private` : undefined}>
          {builtIn ? <Text style={{ color: c.text, fontSize: 15, lineHeight: 21 }}>{builtIn}</Text> : null}
          <Muted style={{ fontSize: 13 }}>{t('labwords.mlPrivateLocal')}</Muted>
        </View>
      ) : null}
      {state === 'loading' ? (
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }} accessible accessibilityLabel={t('labwords.mlLoading')}>
          <ActivityIndicator color={c.textSecondary} />
          <Muted>{t('labwords.mlLoading')}</Muted>
        </View>
      ) : null}
      {state === 'offline' ? (
        <>
          <Muted>{t('labwords.mlOffline')}</Muted>
          <GlassButton title={t('labwords.mlRetry')} variant="glass" onPress={load} />
        </>
      ) : null}
      {state === 'done' && res && !res.pages.length ? <Muted>{t('labwords.mlNone')}</Muted> : null}
      {state === 'done' && res
        ? res.pages.slice(0, 2).map((p) => {
            const short = shortSummary(p.summary);
            return (
              <View key={p.url} style={{ gap: 4 }}>
                <View accessible accessibilityLabel={`${p.title}. ${short}`}>
                  <Text style={[Type.body, { color: c.text, fontWeight: '700' }]}>{p.title}</Text>
                  {short ? <Text style={{ color: c.text, fontSize: 15, lineHeight: 21 }}>{short}</Text> : null}
                </View>
                <Pressable
                  accessibilityRole="link"
                  accessibilityLabel={t('labwords.mlReadMoreA11y', { title: p.title })}
                  onPress={() => openLink(p.url)}
                  hitSlop={8}
                  style={{ minHeight: 44, justifyContent: 'center' }}>
                  <Text style={{ color: c.link, fontSize: 15, fontWeight: '600' }}>{t('labwords.mlReadMore')} ↗</Text>
                </Pressable>
              </View>
            );
          })
        : null}
      {state === 'done' && res && res.pages.length ? (
        <>
          {english ? <Muted style={{ fontSize: 13 }}>{t('labwords.mlEnglish')}</Muted> : null}
          <Muted style={{ fontSize: 13 }}>{t('labwords.mlSource', { date: dateOf(res.checked) })}</Muted>
        </>
      ) : null}
      {state !== 'idle' || !privateCode ? <Muted style={{ fontSize: 12 }}>{t('labwords.mlPrivacy')}</Muted> : null}
    </View>
  );
}

/**
 * Suggestions under a profile field while typing (debounced). Only the letters typed are sent, and
 * nothing when they spell a private name. Picking one gives the clean name and its code.
 */
export function CodeSuggest({ kind, text, picked, onPick }: { kind: SuggestKind; text: string; picked?: string | null; onPick: (s: Suggestion) => void }) {
  const c = useTheme();
  const t = useT();
  const q = text.trim();
  const isPicked = !!picked && picked.toLowerCase() === q.toLowerCase();
  // Results belong to the letters they were asked for; older answers are ignored.
  const [got, setGot] = useState<{ q: string; list: Suggestion[]; offline: boolean }>({ q: '', list: [], offline: false });
  const seq = useRef(0);

  useEffect(() => {
    if (q.length < 2 || isPicked) return;
    const n = ++seq.current;
    const timer = setTimeout(() => {
      suggest(kind, q)
        .then((r) => n === seq.current && setGot({ q, list: r.slice(0, 6), offline: false }))
        .catch(() => n === seq.current && setGot({ q, list: [], offline: true }));
    }, 350);
    return () => clearTimeout(timer);
  }, [kind, q, isPicked]);

  const fresh = got.q === q && q.length >= 2 && !isPicked;
  const list = fresh ? got.list : [];
  const offline = fresh && got.offline;

  if (isPicked)
    return <Muted style={{ fontSize: 13 }}>✓ {t('labwords.sugMatched', { label: picked })}</Muted>;
  if (offline) return <Muted style={{ fontSize: 13 }}>{t('labwords.sugOffline')}</Muted>;
  if (!list.length) return null;
  return (
    <View style={{ gap: 2 }} testID={`suggest-${kind}`}>
      <Text style={[Type.footnote, { color: c.textSecondary, fontWeight: '700' }]}>{t('labwords.sugHead')}</Text>
      {list.map((s, i) => (
        <Pressable
          key={`${s.label}:${i}`}
          accessibilityRole="button"
          accessibilityLabel={t('labwords.sugUse', { label: s.label })}
          onPress={() => onPick(s)}
          testID={`suggest-${kind}-${i}`}
          style={({ pressed }) => ({
            minHeight: 44,
            justifyContent: 'center',
            paddingHorizontal: 10,
            borderRadius: Radius.sm,
            backgroundColor: pressed ? c.glassFill : 'transparent',
            borderTopWidth: i ? 0.5 : 0,
            borderTopColor: c.line,
          })}>
          <Text style={[Type.body, { color: c.text }]}>{s.label}</Text>
        </Pressable>
      ))}
      <Muted style={{ fontSize: 12 }}>{t('labwords.sugPrivacy')}</Muted>
    </View>
  );
}

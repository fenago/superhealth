import { router, Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, TextInput, View } from 'react-native';

import { GlassButton, GlassCard } from '@/components/glass';
import { openLink } from '@/components/rich-text';
import { Disclosure, Muted, Screen } from '@/components/ui';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { fmtDate } from '@/lib/format';
import { useLang } from '@/lib/i18n';
import {
  clearUspstfKey,
  preventionFor,
  setUspstfKey,
  uspstfFor,
  uspstfReady,
  type PreventionItem,
  type PreventionKind,
  type PreventionResult,
  type Sex,
  type UspstfResult,
} from '@/lib/lab-words';
import { activeId } from '@/lib/people';
import { loadForm } from '@/lib/profile';
import { usePromise } from '@/lib/promises';

/**
 * Screenings and shots for you (Labs and Doctor promises, build 30 row 14–15).
 * MyHealthfinder (HHS) for the person's age and sex, in English or Spanish, saved for a month; each item
 * links to its plain-language page and to a home test or lab price when one exists (a FIT kit for colon
 * screening). Private topics (HIV, STIs, pregnancy, drug use) stay folded until tapped.
 * With an optional USPSTF key (Keychain or build config) the official A/B recommendations show too;
 * without one that part simply isn't there.
 */

const USPSTF_KEY_URL = 'https://www.uspreventiveservicestaskforce.org/apps/api.jsp';
const ORDER: PreventionKind[] = ['screening', 'risk', 'concern', 'other'];
const SECTION: Record<PreventionKind, MessageKey> = { screening: 'labwords.secScreening', risk: 'labwords.secRisk', concern: 'labwords.secConcern', other: 'labwords.secOther' };

export default function Prevention() {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const labs = usePromise('labs');
  const [who, setWho] = useState<{ age: number; sex: Sex; tobacco: boolean } | null | undefined>(undefined);
  const [got, setGot] = useState<{ key: string; res: PreventionResult | null; state: 'loading' | 'done' | 'offline' }>({ key: '', res: null, state: 'loading' });
  const [usp, setUsp] = useState<UspstfResult | null>(null);
  const [uspOn, setUspOn] = useState(false);
  const [showPrivate, setShowPrivate] = useState(false);
  const [tries, setTries] = useState(0);
  const listKey = who ? `${who.age}:${who.sex}:${lang}:${tries}` : '';
  const { res, state } = got.key === listKey ? got : { res: null, state: 'loading' as const };

  useEffect(() => {
    loadForm(activeId())
      .then((f) => {
        const age = parseInt(f?.age ?? '', 10);
        const sex = f?.sex === 'F' || f?.sex === 'M' ? f.sex : null;
        setWho(age > 0 && age < 121 && sex ? { age, sex, tobacco: !!f?.on?.includes('s_smoke') } : null);
      })
      .catch(() => setWho(null));
    uspstfReady()
      .then(setUspOn)
      .catch(() => setUspOn(false));
  }, []);

  useEffect(() => {
    if (!who) return;
    let on = true;
    preventionFor(who.age, who.sex, lang)
      .then((r) => on && setGot({ key: listKey, res: r, state: 'done' }))
      .catch(() => on && setGot({ key: listKey, res: null, state: 'offline' }));
    return () => {
      on = false;
    };
  }, [who, lang, listKey]);

  useEffect(() => {
    if (!who || !uspOn) return;
    let on = true;
    // Pregnancy is never sent: it's private. Only age, sex and the tobacco answer.
    uspstfFor({ age: who.age, sex: who.sex, tobacco: who.tobacco })
      .then((r) => on && setUsp(r))
      .catch(() => on && setUsp(null));
    return () => {
      on = false;
    };
  }, [who, uspOn]);
  const uspShown = who && uspOn ? usp : null;

  const dateOf = (iso: string) => fmtDate(`${iso}T12:00:00`, lang);
  const open = (x: PreventionItem) => (
    <View key={x.id} style={{ gap: 6, paddingVertical: 6, borderTopWidth: 0.5, borderTopColor: c.line }} testID={`prev-${x.id}`}>
      <Text style={[Type.body, { color: c.text, fontWeight: '600' }]}>{x.title}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={t('labwords.readA11y', { title: x.title })}
          onPress={() => openLink(x.url)}
          hitSlop={8}
          style={{ minHeight: 44, justifyContent: 'center', paddingRight: 8 }}>
          <Text style={{ color: c.link, fontSize: 15, fontWeight: '600' }}>{t('labwords.read')} ↗</Text>
        </Pressable>
        {x.homeTest ? (
          <GlassButton title={t('labwords.homeTestBtn')} variant="glass" icon="storefront" onPress={() => router.push({ pathname: '/tools/home-tests', params: { test: x.homeTest } } as never)} />
        ) : null}
        {x.labTest ? (
          <GlassButton title={t('labwords.labTestBtn')} variant="glass" icon="testtube.2" onPress={() => router.push({ pathname: '/tools/lab-tests', params: { test: x.labTest } } as never)} />
        ) : null}
      </View>
    </View>
  );

  const items = res?.items ?? [];
  const open_ = items.filter((x) => !x.sensitive);
  const priv = items.filter((x) => x.sensitive);

  return (
    <Screen noTopInset>
      <Stack.Screen options={{ title: t('labwords.title') }} />
      {who === undefined ? <ActivityIndicator color={c.textSecondary} /> : null}
      {who === null ? (
        <GlassCard gap={10} testID="prev-need-profile">
          <Text style={[Type.body, { color: c.text }]}>{t('labwords.needProfile')}</Text>
          <GlassButton title={t('labwords.needProfileBtn')} onPress={() => router.push('/build' as never)} />
          <Muted style={{ fontSize: 13 }}>{t('labwords.privacy')}</Muted>
        </GlassCard>
      ) : null}
      {who ? (
        <>
          <Text style={[Type.body, { color: c.text }]}>{t(who.sex === 'F' ? 'labwords.introF' : 'labwords.introM', { age: who.age })}</Text>
          {state === 'loading' ? (
            <View accessible accessibilityLabel={t('labwords.loading')} style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
              <ActivityIndicator color={c.textSecondary} />
              <Muted>{t('labwords.loading')}</Muted>
            </View>
          ) : null}
          {state === 'offline' ? (
            <GlassCard gap={8}>
              <Muted>{t('labwords.offline')}</Muted>
              <GlassButton title={t('labwords.retry')} variant="glass" onPress={() => setTries((n) => n + 1)} />
            </GlassCard>
          ) : null}
          {state === 'done' && res
            ? ORDER.map((k) => {
                const xs = open_.filter((x) => x.kind === k);
                if (!xs.length) return null;
                return (
                  <GlassCard key={k} gap={6} tint={k === 'screening' ? 'accent' : undefined} testID={`prev-sec-${k}`}>
                    <Text accessibilityRole="header" style={[Type.headline, { color: k === 'screening' ? labs.accent : c.text }]}>
                      {t(SECTION[k])}
                    </Text>
                    {xs.map(open)}
                  </GlassCard>
                );
              })
            : null}
          {state === 'done' && priv.length ? (
            showPrivate ? (
              <GlassCard gap={6} testID="prev-private">
                <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
                  🔒 {t('labwords.privateH')}
                </Text>
                {priv.map(open)}
              </GlassCard>
            ) : (
              <GlassCard gap={6}>
                <Text style={[Type.headline, { color: c.text }]}>🔒 {t('labwords.privateH')}</Text>
                <Muted style={{ fontSize: 13 }}>{t('labwords.privateSub')}</Muted>
                <GlassButton title={t('labwords.privateShow')} variant="glass" onPress={() => setShowPrivate(true)} testID="prev-private-show" />
              </GlassCard>
            )
          ) : null}

          {uspShown && uspShown.recs.length ? (
            <GlassCard gap={8} testID="prev-uspstf">
              <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
                {t('labwords.uspH')}
              </Text>
              {uspShown.recs.map((r) => (
                <View key={r.title} accessible style={{ gap: 2, paddingVertical: 6, borderTopWidth: 0.5, borderTopColor: c.line }}>
                  <Text style={[Type.body, { color: c.text, fontWeight: '600' }]}>{r.title}</Text>
                  <Text style={{ color: c.text, fontSize: 14, fontWeight: '700' }}>{t(r.grade === 'A' ? 'labwords.uspGradeA' : 'labwords.uspGradeB')}</Text>
                  {r.often ? <Muted style={{ fontSize: 13 }}>{t('labwords.uspOften', { often: r.often })}</Muted> : null}
                </View>
              ))}
              <Muted style={{ fontSize: 13 }}>{t('labwords.uspSource', { date: dateOf(uspShown.checked) })}</Muted>
            </GlassCard>
          ) : null}

          {res ? <Muted style={{ fontSize: 13 }}>{t('labwords.source', { date: dateOf(res.checked) })}</Muted> : null}
          <Muted style={{ fontSize: 13 }}>{t('labwords.notAdvice')}</Muted>
          <Muted style={{ fontSize: 13 }}>{t('labwords.privacy')}</Muted>
          <UspstfKeyBox on={uspOn} onChange={setUspOn} />
        </>
      ) : null}
    </Screen>
  );
}

/** Advanced and folded: add or remove the optional USPSTF key (Keychain). No key, no USPSTF section. */
function UspstfKeyBox({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  const c = useTheme();
  const t = useT();
  const [k, setK] = useState('');
  const [msg, setMsg] = useState('');
  return (
    <Disclosure title={t('labwords.uspKeyH')} testID="prev-uspstf-key">
      <View style={{ gap: 8 }}>
        <Muted style={{ fontSize: 13 }}>{t('labwords.uspKeySub')}</Muted>
        {on ? (
          <GlassButton
            title={t('labwords.uspKeyRemove')}
            variant="glass"
            onPress={async () => {
              await clearUspstfKey();
              onChange(await uspstfReady());
              setMsg('');
            }}
          />
        ) : (
          <>
            <TextInput
              accessibilityLabel={t('labwords.uspKeyField')}
              placeholder={t('labwords.uspKeyField')}
              placeholderTextColor={c.textSecondary}
              value={k}
              onChangeText={setK}
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry
              style={{ borderWidth: 0.5, borderColor: c.glassStroke, backgroundColor: c.glassFill, borderRadius: Radius.control, padding: 12, fontSize: 16, color: c.text }}
            />
            <GlassButton
              title={t('labwords.uspKeySave')}
              onPress={async () => {
                const ok = await setUspstfKey(k);
                setMsg(t(ok ? 'labwords.uspKeySaved' : 'labwords.uspKeyBad'));
                if (ok) {
                  setK('');
                  onChange(true);
                }
              }}
            />
            <GlassButton title={t('labwords.uspKeyGet')} variant="glass" icon="arrow.up.right.square" onPress={() => openLink(USPSTF_KEY_URL)} />
          </>
        )}
        {msg ? (
          <Text accessibilityRole="alert" style={{ color: c.text, fontSize: 14 }}>
            {msg}
          </Text>
        ) : null}
      </View>
    </Disclosure>
  );
}

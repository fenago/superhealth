import * as Clipboard from 'expo-clipboard';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Alert, Pressable, ScrollView, Share, Text, TextInput, View } from 'react-native';

import { RichText } from '@/components/rich-text';
import { Button, Card, Chip, Disclosure, H, Hero, Muted, Pill, Screen } from '@/components/ui';
import { ACK, useAck } from '@/lib/consent';
import { tick } from '@/lib/haptics';
import { MicButton } from '@/components/mic-button';
import { GlassButton } from '@/components/glass';
import { PersonSwitcher } from '@/components/person-switcher';
import { usePeople } from '@/lib/people';
import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { content, form, type Run } from '@/lib/content';
import Engine, { type LabResult, type MedMatch, type Plan, type PlanItem } from '@/lib/engine';
import { baseLang, t, useLang, type Lang } from '@/lib/i18n';
import { clearForm, EMPTY_FORM, loadForm, toProfile, type FormState } from '@/lib/profile';
import { dbAvailable } from '@/lib/db';
import { patchForm } from '@/lib/you';
import { useT } from '@/i18n';

const PH = content.ui.placeholders as Record<string, Record<string, string>>;
const ph = (en: string, lang: Lang) => (lang === 'en' ? en : PH[en]?.[lang] ?? en);
const tr = (en: string, x: { es?: string; ht?: string } | undefined, lang: Lang) => (baseLang(lang) === 'en' ? en : x?.[baseLang(lang) as 'es' | 'ht'] ?? en);

const LABEL: Record<string, string> = {};
form.groups.forEach((g) => g.checks.forEach((ck) => (LABEL[ck.id] = ck.label)));

// ---------- form controls ----------
function Check({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  const c = useTheme();
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on }}
      onPress={() => {
        tick();
        onPress();
      }}
      style={({ pressed }) => ({ flexDirection: 'row', gap: 10, alignItems: 'flex-start', paddingVertical: 7, opacity: pressed ? 0.7 : 1 })}>
      <View
        style={{
          width: 22,
          height: 22,
          borderRadius: 6,
          borderWidth: 2,
          borderColor: on ? c.accent : c.line,
          backgroundColor: on ? c.accent : c.surface,
          alignItems: 'center',
          justifyContent: 'center',
          marginTop: 1,
        }}>
        {on ? <Text style={{ color: '#fff', fontSize: 14, fontWeight: '900', lineHeight: 16 }}>✓</Text> : null}
      </View>
      <Text style={{ color: c.text, fontSize: 15.5, lineHeight: 22, flex: 1 }}>{label}</Text>
    </Pressable>
  );
}

function Field(props: React.ComponentProps<typeof TextInput>) {
  const c = useTheme();
  return (
    <TextInput
      placeholderTextColor={c.textSecondary}
      {...props}
      style={[
        { backgroundColor: c.surface, borderColor: c.line, borderWidth: 1, borderRadius: Radius.sm, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15.5, color: c.text },
        props.style,
      ]}
    />
  );
}

// ---------- results ----------
function ItemsList({ items, careful }: { items: PlanItem[]; careful?: boolean }) {
  const c = useTheme();
  const tx = useT();
  return (
    <View style={{ gap: 12 }}>
      {items.map((it, i) => (
        <View key={i} style={{ flexDirection: 'row', gap: 8 }}>
          <Text style={{ color: c.accent, fontWeight: '800', minWidth: 20, fontSize: 15 }}>{i + 1}.</Text>
          <View style={{ flex: 1, gap: 3 }}>
            <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <Text style={{ color: c.text, fontWeight: '700', fontSize: 15.5, flexShrink: 1 }}>{it.r[1]}</Text>
              <Pill kind={'r-' + it.r[3]} label={it.r[3]} />
            </View>
            <Text style={{ color: c.text, fontSize: 14.5, lineHeight: 20 }}>{it.r[2]}</Text>
            <Text style={{ color: careful ? c.danger : c.textSecondary, fontSize: 14, lineHeight: 20 }}>
              <Text style={{ fontWeight: '700' }}>{careful ? tx('screens.buildCareful') : tx('screens.buildWhy')}{' '}</Text>
              {it.why}
            </Text>
            {!careful ? (
              <Text style={{ color: c.textSecondary, fontSize: 14, lineHeight: 20 }}>
                <Text style={{ fontWeight: '700' }}>{tx('screens.buildGetIt')}{' '}</Text>
                {it.r[6]}
              </Text>
            ) : null}
          </View>
        </View>
      ))}
    </View>
  );
}

function Tier({ title, sub, items, open, careful }: { title: string; sub: string; items: PlanItem[]; open?: boolean; careful?: boolean }) {
  const c = useTheme();
  if (!items.length) return null;
  return (
    <Disclosure
      tone={careful ? 'careful' : 'accent'}
      initiallyOpen={open}
      count={items.length}
      title={title}
      sub={<Text style={{ color: c.textSecondary, fontSize: 13.5 }}>{sub}</Text>}>
      <ItemsList items={items} careful={careful} />
    </Disclosure>
  );
}

function Labs({ R }: { R: LabResult[] }) {
  const c = useTheme();
  const tx = useT();
  if (!R.length) return null;
  return (
    <Disclosure tone="accent" initiallyOpen count={R.length} title={tx('screens.buildNumbersTitle')} sub={<Muted>{tx('screens.buildNumbersSub')}</Muted>}>
      {R.map((x, i) => (
        <View key={i} style={{ gap: 4, paddingVertical: 6, borderTopWidth: i ? 1 : 0, borderTopColor: c.line }}>
          <Text style={{ color: c.text, fontWeight: '700', fontSize: 15.5 }}>{x.name}</Text>
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
            <Text style={{ color: c.text, fontWeight: '800', fontSize: 16 }}>{x.val}</Text>
            <Pill kind={'s-' + x.st} label={x.label} />
          </View>
          <Text style={{ color: c.text, fontSize: 14.5, lineHeight: 21 }}>{x.mean}</Text>
        </View>
      ))}
    </Disclosure>
  );
}

function Meds({ mm }: { mm: MedMatch }) {
  const c = useTheme();
  const ack = useAck(ACK.meds);
  const tx = useT();
  if (!mm.found.length && !mm.unknown.length) return null;
  const warning = (
    <View style={{ borderStartWidth: 4, borderStartColor: c.danger, backgroundColor: c.dangerSoft, padding: 12, borderRadius: Radius.sm, gap: 6 }}>
      <Text style={{ color: c.danger, fontSize: 16, fontWeight: '800' }}>{tx('screens.buildNeverStop')}</Text>
      <Text style={{ color: c.text, fontSize: 14.5, lineHeight: 21 }}>
        {tx('screens.buildNeverStopBody')}
      </Text>
    </View>
  );
  if (!ack.done) {
    return (
      <Disclosure tone="accent" initiallyOpen count={mm.found.length} title={tx('screens.buildAddonsTitle')}>
        {warning}
        <Button testID="meds-ack" title={tx('screens.buildAddonsAck')} variant="ghost" onPress={ack.accept} />
      </Disclosure>
    );
  }
  return (
    <Disclosure tone="accent" initiallyOpen count={mm.found.length} title={tx('screens.buildAddonsTitle')}>
      {warning}
      {mm.found.map((x, i) => {
        const M = Engine.MEDS[x.k];
        return (
          <View key={i} style={{ gap: 6, marginTop: 6 }}>
            <Text style={{ color: c.text, fontSize: 16, fontWeight: '700' }}>
              {x.typed} <Text style={{ color: c.textSecondary, fontWeight: '400' }}>({M.label})</Text>
            </Text>
            <Text style={{ color: c.textSecondary, fontSize: 14.5, lineHeight: 21 }}>{M.does}</Text>
            {M.alts.map((a, j) => {
              const r = Engine.BY[a[0]];
              return (
                <View key={j} style={{ flexDirection: 'row', gap: 8 }}>
                  <Text style={{ color: c.accent, fontWeight: '800', minWidth: 20 }}>{j + 1}.</Text>
                  <View style={{ flex: 1, gap: 2 }}>
                    <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      <Text style={{ color: c.text, fontWeight: '700', fontSize: 15 }}>{a[0]}</Text>
                      {r ? <Pill kind={'r-' + r[3]} label={r[3]} /> : null}
                    </View>
                    <Text style={{ color: c.text, fontSize: 14.5, lineHeight: 20 }}>{a[1]}</Text>
                    {r ? <Text style={{ color: c.textSecondary, fontSize: 14 }}>{tx('screens.buildGetItLine', { how: r[6] })}</Text> : null}
                  </View>
                </View>
              );
            })}
            {M.bottom ? <Text style={{ color: c.textSecondary, fontSize: 14.5, lineHeight: 21 }}>{M.bottom}</Text> : null}
            {M.cash ? (
              <Text style={{ color: c.textSecondary, fontSize: 14.5, lineHeight: 21 }}>
                <Text style={{ fontWeight: '700' }}>{tx('screens.buildPayingCash')}{' '}</Text>
                {M.cash}
              </Text>
            ) : null}
          </View>
        );
      })}
      {mm.unknown.length ? (
        <Muted>{tx('screens.buildNotInList', { list: mm.unknown.join(', ') })}</Muted>
      ) : null}
    </Disclosure>
  );
}

// ---------- the doctor summary and shareable text (same wording as the artifact) ----------
function docSummary(f: FormState, p: any, o: Plan) {
  const L: string[] = [];
  L.push('HEALTH SUMMARY FOR MY CLINICIAN');
  L.push('(Made by me with Health Super List, an educational tool. It is not medical advice. Please check everything.)');
  L.push('Age: ' + (p.age || 'not given') + (p.sex ? '   Sex: ' + (p.sex === 'M' ? 'male' : 'female') : ''));
  if (p.preg) L.push('Pregnant, trying or breastfeeding: yes');
  const lif = [p.black ? 'Black/African-American' : '', p.smoke ? 'smokes or vapes, or used to smoke' : '', p.alc ? 'drinks most days or 4+ at a time' : ''].filter(Boolean);
  if (lif.length) L.push('About me: ' + lif.join('; '));
  const ids = (Engine.IDS as string[]).filter((id) => f.on.includes(id));
  const lab = (id: string) => LABEL[id] ?? id;
  const cond = ids.filter((id) => id[0] === 'c').map(lab);
  if (cond.length) L.push('Conditions and symptoms: ' + cond.join('; '));
  const fam = ids.filter((id) => id[0] === 'f').map(lab);
  if (fam.length) L.push('Family history: ' + fam.join('; '));
  const diet = ids.filter((id) => id[0] === 'd').map(lab);
  if (diet.length) L.push('How I eat: ' + diet.join('; '));
  L.push('Medications: ' + (f.meds.trim() || 'none listed'));
  L.push('Allergies: ' + (f.allergy.trim() || 'none listed'));
  if (o.labs.length) {
    L.push('Recent results:');
    o.labs.forEach((x) => L.push('  ' + x.name + ': ' + x.val + ' (' + x.label + ')'));
  }
  if (o.tests.length) {
    L.push("Tests I'd like to discuss:");
    o.tests.slice(0, 8).forEach((it) => L.push('  - ' + it.r[1]));
  }
  if (o.rx.length) {
    L.push("Treatments I'd like to ask about:");
    o.rx.forEach((it) => L.push('  - ' + it.r[1]));
  }
  if (o.careful.length) {
    L.push('Interactions or cautions to check:');
    o.careful.slice(0, 8).forEach((it) => L.push('  - ' + it.r[1] + ': ' + it.why));
  }
  return L.join('\n');
}

function listText(p: any, o: Plan, t5: PlanItem[]) {
  return (
    'MY HEALTH LIST (education, not medical advice)\n' +
    Engine.tierText('Top 5 to ask about first', t5) +
    Engine.labsText(o.labs) +
    Engine.medsText(p.meds) +
    Engine.tierText('Without insurance', o.pay) +
    Engine.tierText('Habits and options to look into', o.start) +
    Engine.tierText('Tests and shots to ask about', o.tests) +
    Engine.tierText('Ask a prescriber about', o.rx) +
    Engine.tierText('Optional extras', o.extra) +
    Engine.tierText('Be careful with these', o.careful, true)
  );
}

// ---------- screen ----------
export default function Build() {
  const c = useTheme();
  const { lang } = useLang();
  const tx = useT();
  const [f, setF] = useState<FormState>(EMPTY_FORM);
  const [built, setBuilt] = useState<FormState | null>(null);
  const [copied, setCopied] = useState('');
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const resultsY = useRef(0);

  const { active } = usePeople();
  // Each change is saved on its own, for the person the form was loaded for (B-041). Medicines and
  // allergies are edited row by row in You, so a stale copy of this form can never delete them.
  const loaded = useRef<{ pid: string; f: FormState } | null>(null);
  // Reload when the tab comes back into view (medicines added from the scanner show up)
  // and whenever a different family member is picked.
  useFocusEffect(
    useCallback(() => {
      let live = true;
      loadForm(active).then((s) => {
        if (!live) return;
        loaded.current = { pid: active, f: s ?? EMPTY_FORM };
        setF(s ?? EMPTY_FORM);
        setBuilt((b) => (b ? (s ?? null) : null));
      });
      return () => {
        live = false;
      };
    }, [active]),
  );

  const update = (patch: Partial<FormState>) => {
    const cur = loaded.current;
    if (!cur) return;
    const next = { ...cur.f, ...patch };
    loaded.current = { pid: cur.pid, f: next };
    setF(next);
    patchForm(cur.pid, cur.f, next).catch((e) => console.warn('patchForm', e));
  };
  const toggle = (id: string) => update({ on: f.on.includes(id) ? f.on.filter((x) => x !== id) : [...f.on, id] });

  const result = useMemo(() => {
    if (!built) return null;
    const p = toProfile(built);
    const o = Engine.plan(p);
    const t5 = o.minor ? [] : Engine.top5(o, p);
    return { p, o, t5, doc: docSummary(built, p, o), text: listText(p, o, t5) };
  }, [built]);

  const build = () => {
    setBuilt({ ...f });
    setCopied('');
    setTimeout(() => scroll.current?.scrollTo({ y: Math.max(0, resultsY.current - 8), animated: true }), 80);
  };

  const clearAll = () =>
    Alert.alert(tx('screens.buildClearQ'), tx('screens.buildClearBody'), [
      { text: tx('screens.acctCancel'), style: 'cancel' },
      {
        text: tx('screens.buildClear'),
        style: 'destructive',
        onPress: () => {
          const pid = loaded.current?.pid ?? active;
          clearForm();
          loaded.current = { pid, f: EMPTY_FORM };
          setF(EMPTY_FORM);
          setBuilt(null);
        },
      },
    ]);

  const groupCount = (gid: string) => {
    const g = form.groups.find((x) => x.id === gid)!;
    let n = g.checks.filter((ck) => f.on.includes(ck.id)).length;
    if (gid === 'g-about') n += (f.age ? 1 : 0) + (f.sex ? 1 : 0) + (f.allergy ? 1 : 0);
    if (gid === 'g-meds') n += f.meds.trim() ? 1 : 0;
    if (gid === 'g-labs') n += Object.values(f.labs).filter(Boolean).length;
    return n || undefined;
  };

  const o = result?.o;
  const p = result?.p;
  const hiS = p && ((p.lab.a1c >= 5.7) || (p.lab.glu >= 100));
  const readNext: { label: string; rest: string; href: string }[] = [];
  if (p) {
    if (p.black) readNext.push({ label: tx('screens.buildRnBlack'), rest: tx('screens.buildRnBlackRest'), href: '#black' });
    if (p.sex === 'M') readNext.push({ label: tx('screens.buildRnMen'), rest: tx('screens.buildRnMenRest'), href: '#men' });
    if (p.smoke) readNext.push({ label: tx('screens.buildRnQuit'), rest: tx('screens.buildRnQuitRest'), href: '#habits' });
    if (p.alc) readNext.push({ label: tx('screens.buildRnAlcohol'), rest: tx('screens.buildRnAlcoholRest'), href: '#habits' });
    if (p.care) readNext.push({ label: tx('screens.buildRnAging'), rest: tx('screens.buildRnAgingRest'), href: '#aging' });
    if (p.d.low || p.d.if || p.c.constip || p.m.glp1 || p.c.kidney) readNext.push({ label: tx('screens.buildRnWater'), rest: tx('screens.buildRnWaterRest'), href: '#water' });
    if (p.d.low || p.d.sugar || p.c.sugar || p.c.weight) readNext.push({ label: tx('screens.buildRnOnTheGo'), rest: tx('screens.buildRnOnTheGoRest'), href: '#onthego' });
    if (p.noins) readNext.push({ label: tx('screens.buildRnFood'), rest: '', href: '#food' });
  }
  const n = o ? o.tests.length + o.start.length + o.rx.length + o.extra.length + o.pay.length : 0;

  return (
    <Screen scrollRef={scroll}>
      <Hero title={t('buildMyList', lang)} subtitle={form.intro} />
      <PersonSwitcher />
      <GlassButton testID="open-insights" title={tx('screens.buildPersonalPicks')} variant="glass" icon="sparkles" onPress={() => router.push('/tools/insights' as never)} />
      {lang !== 'en' ? <Muted style={{ fontStyle: 'italic' }}>{(content.ui as any)[lang]?.build}</Muted> : null}

      {form.groups.map((g) => (
        <Disclosure key={g.id} testID={g.id} tone="card" initiallyOpen={g.id === 'g-about' || g.id === 'g-cond'} count={groupCount(g.id)} title={tr(g.title, g.tr, lang)}>
          {g.id === 'g-about' ? (
            <View style={{ gap: 10 }}>
              <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                <Text style={{ color: c.text, fontWeight: '600' }}>{tx('screens.buildAge')}</Text>
                <Field testID="age" value={f.age} onChangeText={(v) => update({ age: v.replace(/[^0-9]/g, '') })} keyboardType="number-pad" placeholder={tx('screens.buildAgePh')} style={{ width: 90 }} maxLength={3} />
                <Chip label={tx('screens.buildMale')} selected={f.sex === 'M'} onPress={() => update({ sex: f.sex === 'M' ? '' : 'M' })} />
                <Chip label={tx('screens.buildFemale')} selected={f.sex === 'F'} onPress={() => update({ sex: f.sex === 'F' ? '' : 'F' })} />
              </View>
            </View>
          ) : null}
          {g.note && g.id !== 'g-about' ? <Muted>{g.note}</Muted> : null}
          {g.checks.map((ck, i) => (
            <View key={ck.id}>
              <Check label={tr(ck.label, ck.tr, lang)} on={f.on.includes(ck.id)} onPress={() => toggle(ck.id)} />
              {g.id === 'g-about' && ck.id === 's_care' ? (
                <View style={{ gap: 4, marginVertical: 6 }}>
                  <Muted>{tx('screens.buildAllergies')}</Muted>
                  {dbAvailable ? (
                    <EditInYou text={f.allergy} kind="allergies" />
                  ) : (
                    <Field value={f.allergy} onChangeText={(v) => update({ allergy: v })} placeholder={ph('e.g. fish, shellfish, aspirin', lang)} autoCorrect={false} />
                  )}
                </View>
              ) : null}
            </View>
          ))}
          {g.id === 'g-meds' && dbAvailable ? <EditInYou text={f.meds} kind="meds" /> : null}
          {g.id === 'g-meds' && !dbAvailable ? (
            <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
              <Field
                testID="meds"
                value={f.meds}
                onChangeText={(v) => update({ meds: v })}
                placeholder={ph('e.g. rosuvastatin, Ozempic, lisinopril', lang)}
                autoCapitalize="none"
                autoCorrect={false}
                style={{ flex: 1, minWidth: 0 }}
              />
              <MicButton lang={lang} onText={(t) => update({ meds: f.meds ? `${f.meds}, ${t}` : t })} />
            </View>
          ) : null}
          {g.labs ? (
            <View style={{ gap: 12 }}>
              {g.labs.map((lab) => {
                const ids = lab.ids.map((x) => x.replace(/^lab_/, ''));
                return (
                  <View key={lab.name} style={{ gap: 4 }}>
                    <Text style={{ color: c.text, fontWeight: '600', fontSize: 15 }}>
                      {lab.name} <Text style={{ color: c.textSecondary, fontWeight: '400', fontSize: 13 }}>{lab.unit}</Text>
                    </Text>
                    <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                      {ids.map((id, j) => (
                        <Field
                          key={id}
                          testID={'lab_' + id}
                          value={f.labs[id] ?? ''}
                          onChangeText={(v) => update({ labs: { ...f.labs, [id]: v.replace(/[^0-9.]/g, '') } })}
                          keyboardType="decimal-pad"
                          placeholder={ids.length > 1 ? (j ? tx('screens.buildBottom') : tx('screens.buildTop')) : ''}
                          style={{ flex: 1 }}
                        />
                      ))}
                      {id_isLpa(ids) ? (
                        <>
                          <Chip label="nmol/L" selected={f.lpaU === 'nmol'} onPress={() => update({ lpaU: 'nmol' })} />
                          <Chip label="mg/dL" selected={f.lpaU === 'mg'} onPress={() => update({ lpaU: 'mg' })} />
                        </>
                      ) : null}
                    </View>
                  </View>
                );
              })}
            </View>
          ) : null}
        </Disclosure>
      ))}

      <View style={{ gap: 10 }}>
        <Button testID="build-btn" title={t('buildMyList', lang)} onPress={build} />
        <Button title={tx('screens.buildClearInfo')} variant="ghost" onPress={clearAll} />
        <Muted style={{ textAlign: 'center', fontSize: 13 }}>{tx('screens.buildStaysHere')}</Muted>
      </View>

      <View onLayout={(e) => (resultsY.current = e.nativeEvent.layout.y)} style={{ gap: 12 }} testID="results">
        {result && o?.minor ? (
          <Card>
            <Text style={{ color: c.text }}>{tx('screens.buildAdultsOnly')}</Text>
            <Button title={tx('screens.buildPersonalPicks')} onPress={() => router.push('/tools/insights' as never)} />
            <Button title={tx('screens.buildKids')} variant="ghost" onPress={() => router.push('/guide/kids')} />
          </Card>
        ) : null}
        {result && o && !o.minor ? (
          <>
            <View style={{ borderStartWidth: 4, borderStartColor: c.danger, backgroundColor: c.dangerSoft, padding: 12, borderRadius: Radius.sm }}>
              <Text style={{ color: c.text, fontSize: 14.5, lineHeight: 21 }}>
                <Text style={{ fontWeight: '700' }}>{tx('screens.buildEduBold')}</Text> {tx('screens.buildEduRest')}
              </Text>
            </View>
            <GlassButton title={tx('screens.buildPicksLong')} icon="sparkles" onPress={() => router.push('/tools/insights' as never)} />
            <H level={3}>
              {o.careful.length ? tx('screens.buildYourListCareful', { count: n, careful: o.careful.length }) : tx('screens.buildYourList', { count: n })}
            </H>
            {o.needAge ? <Muted>{tx('screens.buildNeedAge')}</Muted> : null}
            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
              <Button title={tx('screens.buildShareList')} onPress={() => Share.share({ message: result.text })} style={{ flexGrow: 1 }} />
              <Button
                title={copied === 'list' ? tx('screens.buildCopied') : tx('screens.buildCopyList')}
                variant="ghost"
                onPress={async () => {
                  await Clipboard.setStringAsync(result.text);
                  setCopied('list');
                }}
                style={{ flexGrow: 1 }}
              />
            </View>

            <Tier title={tx('screens.buildTop5')} sub={tx('screens.buildTop5Sub')} items={result.t5} open />

            {p.c.sugar || p.f.sugar || hiS ? (
              <RichText
                style={{ color: c.textSecondary, fontSize: 14.5 }}
                runs={[
                  { t: tx('screens.buildSugarMatters'), b: 1 },
                  { t: tx('screens.buildSugarRead', { why: p.c.sugar ? tx('screens.buildSugarWhyBlood') : hiS ? tx('screens.buildSugarWhyLab') : tx('screens.buildSugarWhyFamily') }) },
                  { t: tx('screens.buildSugarLink'), href: '#sugar' },
                  { t: tx('screens.buildSugarRest') },
                ]}
              />
            ) : p.d.sugar || p.d.low ? (
              <RichText
                style={{ color: c.textSecondary, fontSize: 14.5 }}
                runs={[{ t: tx('screens.buildAvoidSugar') }, { t: tx('screens.buildSweetenersLink'), href: '#sugar' }, { t: tx('screens.buildSweetenersRest') }]}
              />
            ) : null}

            {readNext.length ? (
              <Card style={{ gap: 6 }}>
                <Text style={{ color: c.text, fontWeight: '700' }}>{tx('screens.buildReadNext')}</Text>
                {readNext.map((x) => (
                  <RichText key={x.label} runs={[{ t: '• ' }, { t: x.label, href: x.href } as Run, { t: x.rest }]} style={{ fontSize: 14.5 }} />
                ))}
              </Card>
            ) : null}
            {p.allergy.trim() ? <Muted>{tx('screens.buildAllergiesNoted', { allergy: p.allergy })}</Muted> : null}

            <Labs R={o.labs} />
            <Meds mm={p.meds} />
            <Tier title={tx('screens.buildTierPay')} sub={tx('screens.buildTierPaySub')} items={o.pay} />
            <Tier title={tx('screens.buildTierStart')} sub={tx('screens.buildTierStartSub')} items={o.start} open />
            <Tier title={tx('screens.buildTierTests')} sub={tx('screens.buildTierTestsSub')} items={o.tests} />
            <Tier title={tx('screens.buildTierRx')} sub={tx('screens.buildTierRxSub')} items={o.rx} />
            <Tier title={tx('screens.buildTierExtra')} sub={tx('screens.buildTierExtraSub')} items={o.extra} />
            <Tier title={tx('screens.buildTierCareful')} sub={tx('screens.buildTierCarefulSub')} items={o.careful} open={o.hardWarn} careful />
            <Muted>{tx('screens.buildLeftOut')}</Muted>

            <Disclosure tone="accent" title={tx('screens.buildDocSummary')} sub={<Muted>{tx('screens.buildDocSummarySub')}</Muted>}>
              <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                <Button title={tx('screens.buildShareSummary')} onPress={() => Share.share({ message: result.doc })} style={{ flexGrow: 1 }} />
                <Button
                  title={copied === 'doc' ? tx('screens.buildCopied') : tx('screens.buildCopySummary')}
                  variant="ghost"
                  onPress={async () => {
                    await Clipboard.setStringAsync(result.doc);
                    setCopied('doc');
                  }}
                  style={{ flexGrow: 1 }}
                />
              </View>
              <Text selectable style={{ fontFamily: 'Menlo', fontSize: 12.5, lineHeight: 18, color: c.text, backgroundColor: c.backgroundElement, padding: 12, borderRadius: Radius.sm }}>
                {result.doc}
              </Text>
            </Disclosure>
          </>
        ) : null}
      </View>
    </Screen>
  );
}

function id_isLpa(ids: string[]) {
  return ids.length === 1 && ids[0] === 'lpa';
}

/** Medicines and allergies, read-only here: they are changed one at a time in You, so nothing is lost. */
function EditInYou({ text, kind }: { text: string; kind: 'meds' | 'allergies' }) {
  const c = useTheme();
  const t = useT();
  return (
    <View style={{ gap: 2 }} testID={`build-${kind}`}>
      <Text style={{ color: c.text, fontSize: 16 }}>{text.trim() || t('you.formMedsNone')}</Text>
      <Muted>{t('you.formMedsSub')}</Muted>
      <Text accessibilityRole="link" onPress={() => router.push(`/you/${kind}` as never)} style={{ color: c.link, fontSize: 15, fontWeight: '600', paddingVertical: 8 }}>
        {t('you.changeInYou')} ›
      </Text>
    </View>
  );
}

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
import { t, useLang, type Lang } from '@/lib/i18n';
import { clearForm, EMPTY_FORM, loadForm, toProfile, type FormState } from '@/lib/profile';
import { dbAvailable } from '@/lib/db';
import { patchForm } from '@/lib/you';
import { useT } from '@/i18n';

const PH = content.ui.placeholders as Record<string, Record<string, string>>;
const ph = (en: string, lang: Lang) => (lang === 'en' ? en : PH[en]?.[lang] ?? en);
const tr = (en: string, x: { es?: string; ht?: string } | undefined, lang: Lang) => (lang === 'en' ? en : x?.[lang] ?? en);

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
              <Text style={{ fontWeight: '700' }}>{careful ? 'Careful: ' : 'Why: '}</Text>
              {it.why}
            </Text>
            {!careful ? (
              <Text style={{ color: c.textSecondary, fontSize: 14, lineHeight: 20 }}>
                <Text style={{ fontWeight: '700' }}>Get it: </Text>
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
  if (!R.length) return null;
  return (
    <Disclosure tone="accent" initiallyOpen count={R.length} title="Your numbers, explained" sub={<Muted>What each result means for you. Your list below already accounts for them.</Muted>}>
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
  if (!mm.found.length && !mm.unknown.length) return null;
  const warning = (
    <View style={{ borderLeftWidth: 4, borderLeftColor: c.danger, backgroundColor: c.dangerSoft, padding: 12, borderRadius: Radius.sm, gap: 6 }}>
      <Text style={{ color: c.danger, fontSize: 16, fontWeight: '800' }}>Never stop, skip or cut a prescription because of anything here.</Text>
      <Text style={{ color: c.text, fontSize: 14.5, lineHeight: 21 }}>
        Some of these medicines prevent heart attacks, strokes or seizures, and stopping suddenly can be dangerous. The ideas below are
        add-ons that may work alongside your prescription, not replacements. Bring them to your prescriber or pharmacist before you
        change anything, because some interact with medicines.
      </Text>
    </View>
  );
  if (!ack.done) {
    return (
      <Disclosure tone="accent" initiallyOpen count={mm.found.length} title="Add-ons to discuss with your prescriber">
        {warning}
        <Button testID="meds-ack" title="I understand. Show the add-ons" variant="ghost" onPress={ack.accept} />
      </Disclosure>
    );
  }
  return (
    <Disclosure tone="accent" initiallyOpen count={mm.found.length} title="Add-ons to discuss with your prescriber">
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
                    {r ? <Text style={{ color: c.textSecondary, fontSize: 14 }}>Get it: {r[6]}</Text> : null}
                  </View>
                </View>
              );
            })}
            {M.bottom ? <Text style={{ color: c.textSecondary, fontSize: 14.5, lineHeight: 21 }}>{M.bottom}</Text> : null}
            {M.cash ? (
              <Text style={{ color: c.textSecondary, fontSize: 14.5, lineHeight: 21 }}>
                <Text style={{ fontWeight: '700' }}>Paying cash: </Text>
                {M.cash}
              </Text>
            ) : null}
          </View>
        );
      })}
      {mm.unknown.length ? (
        <Muted>Not in this list yet: {mm.unknown.join(', ')}. Ask a pharmacist about add-ons and interactions for these.</Muted>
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
    Alert.alert('Clear my info?', 'This removes everything you entered from this phone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Clear',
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
    if (p.black) readNext.push({ label: 'Black health', rest: ': blood pressure, kidneys, prostate, sickle cell trait, lupus and pregnancy risks', href: '#black' });
    if (p.sex === 'M') readNext.push({ label: "Men's health", rest: ': what to check and when', href: '#men' });
    if (p.smoke) readNext.push({ label: 'Free help to quit', rest: ': free patches and coaching (1-877-U-CAN-NOW in Florida, 1-800-QUIT-NOW anywhere)', href: '#habits' });
    if (p.alc) readNext.push({ label: 'Cutting back on alcohol', rest: ": don't stop suddenly if you drink heavily every day; get help to do it safely", href: '#habits' });
    if (p.care) readNext.push({ label: 'Aging parents and caregiving', rest: ': Medicare help, memory, falls and planning ahead', href: '#aging' });
    if (p.d.low || p.d.if || p.c.constip || p.m.glp1 || p.c.kidney) readNext.push({ label: 'Water', rest: ': how much to drink and how to make it easy', href: '#water' });
    if (p.d.low || p.d.sugar || p.c.sugar || p.c.weight) readNext.push({ label: 'Eating on the go', rest: ': what to order at fast food places and gas stations', href: '#onthego' });
    if (p.noins) readNext.push({ label: 'Food help and Paying for care', rest: '', href: '#food' });
  }
  const n = o ? o.tests.length + o.start.length + o.rx.length + o.extra.length + o.pay.length : 0;

  return (
    <Screen scrollRef={scroll}>
      <Hero title={t('buildMyList', lang)} subtitle={form.intro} />
      <PersonSwitcher />
      <GlassButton testID="open-insights" title="See personal picks" variant="glass" icon="sparkles" onPress={() => router.push('/tools/insights' as never)} />
      {lang !== 'en' ? <Muted style={{ fontStyle: 'italic' }}>{(content.ui as any)[lang]?.build}</Muted> : null}

      {form.groups.map((g) => (
        <Disclosure key={g.id} testID={g.id} tone="card" initiallyOpen={g.id === 'g-about' || g.id === 'g-cond'} count={groupCount(g.id)} title={tr(g.title, g.tr, lang)}>
          {g.id === 'g-about' ? (
            <View style={{ gap: 10 }}>
              <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                <Text style={{ color: c.text, fontWeight: '600' }}>Age</Text>
                <Field testID="age" value={f.age} onChangeText={(v) => update({ age: v.replace(/[^0-9]/g, '') })} keyboardType="number-pad" placeholder="e.g. 52" style={{ width: 90 }} maxLength={3} />
                <Chip label="Male" selected={f.sex === 'M'} onPress={() => update({ sex: f.sex === 'M' ? '' : 'M' })} />
                <Chip label="Female" selected={f.sex === 'F'} onPress={() => update({ sex: f.sex === 'F' ? '' : 'F' })} />
              </View>
            </View>
          ) : null}
          {g.note && g.id !== 'g-about' ? <Muted>{g.note}</Muted> : null}
          {g.checks.map((ck, i) => (
            <View key={ck.id}>
              <Check label={tr(ck.label, ck.tr, lang)} on={f.on.includes(ck.id)} onPress={() => toggle(ck.id)} />
              {g.id === 'g-about' && ck.id === 's_care' ? (
                <View style={{ gap: 4, marginVertical: 6 }}>
                  <Muted>Allergies to medicines or foods (optional)</Muted>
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
                          placeholder={ids.length > 1 ? (j ? 'bottom' : 'top') : ''}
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
        <Button title="Clear my info" variant="ghost" onPress={clearAll} />
        <Muted style={{ textAlign: 'center', fontSize: 13 }}>Your answers stay on this phone. Nothing is sent anywhere.</Muted>
      </View>

      <View onLayout={(e) => (resultsY.current = e.nativeEvent.layout.y)} style={{ gap: 12 }} testID="results">
        {result && o?.minor ? (
          <Card>
            <Text style={{ color: c.text }}>The full list is for adults 18 and older. For children and teens, see their personal picks and Kids and family.</Text>
            <Button title="See personal picks" onPress={() => router.push('/tools/insights' as never)} />
            <Button title="Kids and family" variant="ghost" onPress={() => router.push('/guide/kids')} />
          </Card>
        ) : null}
        {result && o && !o.minor ? (
          <>
            <View style={{ borderLeftWidth: 4, borderLeftColor: c.danger, backgroundColor: c.dangerSoft, padding: 12, borderRadius: Radius.sm }}>
              <Text style={{ color: c.text, fontSize: 14.5, lineHeight: 21 }}>
                <Text style={{ fontWeight: '700' }}>This list is education, not a diagnosis or treatment plan.</Text> It is built from general
                guidelines and what you entered. Only a clinician who examines you can tell you what is right for you. Emergency? Call 911.
              </Text>
            </View>
            <GlassButton title="See personal picks: what to consider, ask and explore" icon="sparkles" onPress={() => router.push('/tools/insights' as never)} />
            <H level={3}>
              Your list: {n} items{o.careful.length ? `, plus ${o.careful.length} to be careful with` : ''}
            </H>
            {o.needAge ? <Muted>Add your age for screening tests matched to it.</Muted> : null}
            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
              <Button title="Share my list" onPress={() => Share.share({ message: result.text })} style={{ flexGrow: 1 }} />
              <Button
                title={copied === 'list' ? 'Copied' : 'Copy my list'}
                variant="ghost"
                onPress={async () => {
                  await Clipboard.setStringAsync(result.text);
                  setCopied('list');
                }}
                style={{ flexGrow: 1 }}
              />
            </View>

            <Tier title="Your top 5 to ask about first" sub="Educational picks based on what you entered. Talk them over with a doctor or pharmacist before you start anything." items={result.t5} open />

            {p.c.sugar || p.f.sugar || hiS ? (
              <RichText
                style={{ color: c.textSecondary, fontSize: 14.5 }}
                runs={[
                  { t: 'Sugar matters most for you', b: 1 },
                  { t: ` (${p.c.sugar ? 'your blood sugar' : hiS ? 'your lab result' : 'your family history of diabetes'}). Read ` },
                  { t: 'Sugar and healthy eating', href: '#sugar' },
                  { t: ': where sugar hides, which sweeteners to avoid, and swaps that keep the family recipes.' },
                ]}
              />
            ) : p.d.sugar || p.d.low ? (
              <RichText
                style={{ color: c.textSecondary, fontSize: 14.5 }}
                runs={[{ t: 'You already avoid sugar. Check ' }, { t: 'which sweeteners to watch', href: '#sugar' }, { t: ': many monk fruit and stevia products are mostly erythritol.' }]}
              />
            ) : null}

            {readNext.length ? (
              <Card style={{ gap: 6 }}>
                <Text style={{ color: c.text, fontWeight: '700' }}>Read next, picked for you:</Text>
                {readNext.map((x) => (
                  <RichText key={x.label} runs={[{ t: '• ' }, { t: x.label, href: x.href } as Run, { t: x.rest }]} style={{ fontSize: 14.5 }} />
                ))}
              </Card>
            ) : null}
            {p.allergy.trim() ? <Muted>Allergies noted: {p.allergy}. The page checks common ones only; always tell the pharmacist.</Muted> : null}

            <Labs R={o.labs} />
            <Meds mm={p.meds} />
            <Tier title="Getting care and medications without insurance" sub="No insurance does not mean no medication. These are the routes that work." items={o.pay} />
            <Tier title="Habits and options to look into" sub="Good evidence, no prescription needed. Check with a pharmacist if you take medicines." items={o.start} open />
            <Tier title="Tests and shots to ask about" sub="Most can be self-ordered or done at a pharmacy. A clinician can tell you which ones you need." items={o.tests} />
            <Tier title="Ask a prescriber or dentist about" sub="These need a prescription, an order or a professional." items={o.rx} />
            <Tier title="Also worth knowing" sub="Smaller benefits, tips and warning signs to watch for." items={o.extra} />
            <Tier title="Be careful with these" sub="Not always off-limits. Read the note for each." items={o.careful} open={o.hardWarn} careful />
            <Muted>Weak-evidence items and anything marked Skip are left out. Take this list to a prescriber or pharmacist before starting anything new.</Muted>

            <Disclosure tone="accent" title="Summary for my doctor" sub={<Muted>One page to show or send at your next visit.</Muted>}>
              <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                <Button title="Share summary" onPress={() => Share.share({ message: result.doc })} style={{ flexGrow: 1 }} />
                <Button
                  title={copied === 'doc' ? 'Copied' : 'Copy summary'}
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

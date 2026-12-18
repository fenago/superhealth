import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Linking, Platform, Text, TextInput, View } from 'react-native';

import { ActionPill, ChoiceChip } from '@/components/care-ui';
import { Icon } from '@/components/calm';
import { GlassCard } from '@/components/glass';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { careTeamOf } from '@/lib/care-team';
import { axisNum, DENTAL_DONE, EYE_DONE, lensNum, QUICK, type Area, type Context, type DentalEye, type Done, type EyeRx, type QuickTag } from '@/lib/dental-eye';
import { loadDentalEye, saveDentalEyeVisit, saveQuick, saveWear } from '@/lib/dental-eye-store';
import { localeOf } from '@/lib/format';
import { useLang } from '@/lib/i18n';
import { showPartial } from '@/lib/med-start-input';
import { partialDate } from '@/lib/partial-date';
import { onDataChanged } from '@/lib/repo/base';
import { todayLocal } from '@/lib/use-care';
import { loadYou } from '@/lib/you';

/**
 * Body basics → Teeth and eyes (owner): the last dental visit and eye exam, what was done, the glasses or contacts
 * prescription, when to go next and why (from their own record), and one form to add a visit. Everything is saved
 * as records the health graph is built from (lib/dental-eye-store.ts). Words: src/i18n/teeth.ts.
 */
type RxBox = { sph: string; cyl: string; axis: string; add: string };
const EMPTY_RX: RxBox = { sph: '', cyl: '', axis: '', add: '' };
const doneKey = (area: Area, d: Done) => `teeth.done_${area === 'eye' && d === 'exam' ? 'eye_exam' : d}` as MessageKey;
const addMonths = (day: string, m: number) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + m);
  return d.toISOString().slice(0, 10);
};
/** Opens the phone's maps app with a search; no location is sent anywhere but the maps app. */
const openMaps = (q: string) => {
  const e = encodeURIComponent(q);
  Linking.openURL(Platform.OS === 'android' ? `geo:0,0?q=${e}` : `https://maps.apple.com/?q=${e}`).catch(() => {});
};

export function DentalEyeCard({ personId }: { personId: string }) {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const loc = localeOf(lang);
  const [d, setD] = useState<DentalEye | null>(null);
  const [docs, setDocs] = useState<{ dental: string[]; eye: string[] }>({ dental: [], eye: [] });
  const [form, setForm] = useState<Area | null>(null);
  const [msg, setMsg] = useState('');

  const [tick, setTick] = useState(0);
  const load = useCallback(() => setTick((n) => n + 1), []);
  useEffect(() => onDataChanged(load), [load]);
  useEffect(() => {
    let live = true;
    (async () => {
      const you = await loadYou(personId);
      const team = careTeamOf(you);
      const next = await loadDentalEye(personId, you);
      if (!live) return;
      setDocs({ dental: team.filter((m) => m.role === 'dentist').map((m) => m.name), eye: team.filter((m) => m.role === 'eye').map((m) => m.name) });
      setD(next);
    })().catch(() => live && setD((x) => x ?? { dental: { every: 182, due: false, because: [] }, eye: { every: 730, due: false, because: [] }, tell: [] }));
    return () => {
      live = false;
    };
  }, [personId, tick]);
  if (!d) return null;

  const day = (on: string) => showPartial(on, loc);
  const line = (text: string, color = c.textSecondary, id?: string) => (
    <Text testID={id} style={[Type.subheadline, { color }]}>
      {text}
    </Text>
  );
  const section = (area: Area) => {
    const s = d[area];
    const due = s.due;
    return (
      <View style={{ gap: 6 }} testID={`teeth-${area}`}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Icon sf={area === 'dental' ? 'mouth' : 'eye'} size={20} color={c.accent} />
          <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
            {t(area === 'dental' ? 'teeth.teeth' : 'teeth.eyes')}
          </Text>
        </View>
        {s.last ? (
          <Text style={[Type.body, { color: c.text }]}>
            {t(area === 'dental' ? 'teeth.lastDental' : 'teeth.lastEye', { date: day(s.last.on) })}
            {s.last.what ? ` · ${s.last.what}` : ''}
            {s.last.doctor ? ` · ${t('teeth.with', { name: s.last.doctor })}` : ''}
          </Text>
        ) : (
          line(t(area === 'dental' ? 'teeth.noDental' : 'teeth.noEye'), c.text)
        )}
        {s.last && s.nextOn ? line(due ? t('teeth.dueNow') : t('teeth.next', { date: day(s.nextOn) }), due ? c.accent : c.textSecondary, `teeth-${area}-next`) : null}
        {!s.last && due ? line(t(area === 'dental' ? 'teeth.dueNever' : 'teeth.dueNeverEye'), c.accent) : null}
        {s.last || (area === 'eye' && s.because.length) ? line(area === 'dental' ? t('teeth.everyDental') : s.every <= 365 ? t('teeth.everyEye1') : t('teeth.everyEye2')) : null}
        {s.because.map((k) => (
          <View key={k}>{line(t(`teeth.${k}` as MessageKey))}</View>
        ))}
        {d.tell
          .filter((x) => x.area === area)
          .map((x) => (
            <View key={x.key}>{line(t(`teeth.${x.key}` as MessageKey, { med: x.med }), c.text)}</View>
          ))}
        {area === 'eye' ? <EyeExtras d={d} personId={personId} onSaved={load} onAddRx={() => { setMsg(''); setForm('eye'); }} /> : <Quick d={d} personId={personId} tags={['tooth:missing', 'tooth:wisdom', 'tooth:gums']} onSaved={load} />}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
          <ActionPill primary={due} label={t('teeth.addVisit')} testID={`teeth-${area}-add`} onPress={() => { setMsg(''); setForm(area); }} />
          <ActionPill label={t('teeth.snap')} onPress={() => router.push('/tools/snap' as never)} />
          <ActionPill label={t(area === 'dental' ? 'teeth.findDentist' : 'teeth.findEye')} onPress={() => openMaps(area === 'dental' ? 'dentist' : 'optometrist')} />
          {area === 'dental' ? <ActionPill label={t('teeth.lowCost')} onPress={() => openMaps('low cost dental clinic')} /> : null}
        </View>
        {form === area ? (
          <VisitForm
            area={area}
            personId={personId}
            doctors={docs[area]}
            onDone={(m) => {
              setForm(null);
              setMsg(m);
              load();
            }}
            onCancel={() => setForm(null)}
          />
        ) : null}
      </View>
    );
  };

  return (
    <GlassCard gap={14} testID="dental-eye-card">
      <View style={{ gap: 4 }}>
        <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>
          {t('teeth.title')}
        </Text>
        {line(t('teeth.sub'))}
      </View>
      {msg ? (
        <Text accessibilityLiveRegion="polite" testID="teeth-saved" style={[Type.subheadline, { color: c.accent }]}>
          {msg}
        </Text>
      ) : null}
      {section('dental')}
      <View style={{ height: 1, backgroundColor: c.line }} />
      {section('eye')}
    </GlassCard>
  );
}

/** Quick questions (QUICK): chips; a second tap on the chosen one clears it. Each answer is one fact in the record. */
function Quick({ d, personId, tags, onSaved }: { d: DentalEye; personId: string; tags: QuickTag[]; onSaved: () => void }) {
  const c = useTheme();
  const t = useT();
  return (
    <View style={{ gap: 6 }}>
      {tags.map((tag) => {
        const now = (d.quick as Record<string, string> | undefined)?.[tag];
        const k = tag.replace(':', '_');
        return (
          <View key={tag} style={{ gap: 6 }}>
            <Text style={[Type.subheadline, { color: c.textSecondary }]}>{t(`teeth.q_${k}` as MessageKey)}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {Object.keys(QUICK[tag].options).map((o) => (
                <ChoiceChip key={o} testID={`teeth-q-${k}-${o}`} label={t(`teeth.q_${k}_${o}` as MessageKey)} selected={now === o} onPress={() => saveQuick(personId, tag, now === o ? null : o).then(onSaved).catch(() => {})} />
              ))}
            </View>
          </View>
        );
      })}
    </View>
  );
}

/** The glasses / contacts prescription on file, "do you wear glasses or contacts?" and "do you have your last prescription?". */
function EyeExtras({ d, personId, onSaved, onAddRx }: { d: DentalEye; personId: string; onSaved: () => void; onAddRx: () => void }) {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const rx = (label: string, r?: { right?: string; left?: string; on: string }) =>
    r && (r.right || r.left) ? (
      <Text style={[Type.subheadline, { color: c.text }]}>
        {label}: {t('teeth.rxRight')} {r.right ?? '—'} · {t('teeth.rxLeft')} {r.left ?? '—'} ({t('teeth.rxOn', { date: showPartial(r.on, localeOf(lang)) })})
      </Text>
    ) : null;
  return (
    <View style={{ gap: 6 }}>
      {rx(t('teeth.glasses'), d.eye.glasses)}
      {rx(t('teeth.contacts'), d.eye.contacts)}
      {rx(t('teeth.pressure'), d.eye.pressure)}
      <Text style={[Type.subheadline, { color: c.textSecondary }]}>{t('teeth.wearQ')}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {(['glasses', 'contacts', 'both', 'none'] as NonNullable<Context['wears']>[]).map((w) => (
          <ChoiceChip key={w} testID={`teeth-wear-${w}`} label={t(`teeth.wear_${w}` as MessageKey)} selected={d.eye.wears === w} onPress={() => saveWear(personId, d.eye.wears === w ? null : w).then(onSaved).catch(() => {})} />
        ))}
      </View>
      {d.eye.wears && d.eye.wears !== 'none' && !d.eye.glasses && !d.eye.contacts ? (
        <>
          <Quick d={d} personId={personId} tags={['eye:rx']} onSaved={onSaved} />
          {d.quick?.['eye:rx'] === 'have' ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              <ActionPill primary label={t('teeth.rxType')} testID="teeth-rx-type" onPress={onAddRx} />
              <ActionPill label={t('teeth.rxSnap')} onPress={() => router.push('/tools/snap' as never)} />
            </View>
          ) : d.quick?.['eye:rx'] === 'none' ? (
            <Text style={[Type.subheadline, { color: c.text }]}>{t('teeth.rxAsk')}</Text>
          ) : null}
        </>
      ) : null}
    </View>
  );
}

function VisitForm({ area, personId, doctors, onDone, onCancel }: { area: Area; personId: string; doctors: string[]; onDone: (msg: string) => void; onCancel: () => void }) {
  const c = useTheme();
  const t = useT();
  const today = todayLocal();
  const [when, setWhen] = useState<'today' | 'other'>('today');
  const [typed, setTyped] = useState('');
  const [done, setDone] = useState<Done[]>(area === 'dental' ? ['cleaning', 'exam'] : ['exam']);
  const [doctor, setDoctor] = useState(doctors[0] ?? '');
  const [found, setFound] = useState('');
  const [where, setWhere] = useState('');
  const [right, setRight] = useState<RxBox>(EMPTY_RX);
  const [left, setLeft] = useState<RxBox>(EMPTY_RX);
  const [pR, setPR] = useState('');
  const [pL, setPL] = useState('');
  const [next, setNext] = useState<0 | 3 | 6 | 12>(0);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const opts = (area === 'dental' ? DENTAL_DONE : EYE_DONE) as readonly Done[];
  const toggle = (x: Done) => setDone((v) => (v.includes(x) ? v.filter((y) => y !== x) : [...v, x]));
  const rxKind = done.includes('contacts_rx') ? 'contacts' : done.includes('glasses_rx') ? 'glasses' : null;
  const hasWork = done.some((x) => ['filling', 'crown', 'root_canal', 'extraction', 'implant', 'deep_cleaning', 'laser', 'cataract', 'injection'].includes(x));

  const box = (label: string, value: string, set: (v: string) => void, opts2: { ph?: string; num?: boolean; id?: string; grow?: boolean } = {}) => (
    <View style={{ gap: 4, flexGrow: opts2.grow ? 1 : 0, minWidth: opts2.num ? 70 : 200, flexBasis: opts2.num ? 70 : undefined }}>
      <Text style={[Type.footnote, { color: c.textSecondary }]}>{label}</Text>
      <TextInput
        testID={opts2.id}
        value={value}
        onChangeText={set}
        placeholder={opts2.ph}
        placeholderTextColor={c.textSecondary}
        accessibilityLabel={label}
        autoCorrect={false}
        spellCheck={false}
        keyboardType={opts2.num ? 'numbers-and-punctuation' : 'default'}
        style={{ borderWidth: 1, borderColor: c.glassStroke, borderRadius: Radius.sm, paddingHorizontal: 10, minHeight: 44, color: c.text, fontSize: 17 }}
      />
    </View>
  );
  const rxRow = (label: string, v: RxBox, set: (x: RxBox) => void, side: string) => (
    <View style={{ gap: 4 }}>
      <Text style={[Type.subheadline, { color: c.text, fontWeight: '600' }]}>{label}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {box(t('teeth.sph'), v.sph, (x) => set({ ...v, sph: x }), { num: true, id: `rx-${side}-sph` })}
        {box(t('teeth.cyl'), v.cyl, (x) => set({ ...v, cyl: x }), { num: true, id: `rx-${side}-cyl` })}
        {box(t('teeth.axis'), v.axis, (x) => set({ ...v, axis: x.replace(/[^0-9]/g, '') }), { num: true, id: `rx-${side}-axis` })}
        {box(t('teeth.add'), v.add, (x) => set({ ...v, add: x }), { num: true })}
      </View>
    </View>
  );
  const readRx = (b: RxBox): EyeRx | undefined | 'bad' => {
    if (!b.sph && !b.cyl && !b.axis && !b.add) return undefined;
    const sph = lensNum(b.sph);
    const cyl = b.cyl ? lensNum(b.cyl) : undefined;
    const axis = b.axis ? axisNum(b.axis) : undefined;
    const add = b.add ? lensNum(b.add) : undefined;
    if (sph == null || (b.cyl && cyl == null) || (b.axis && axis == null) || (b.add && add == null)) return 'bad';
    return { sph, cyl, axis: cyl ? axis : undefined, add };
  };

  const save = async () => {
    setErr('');
    let on = today;
    if (when === 'other') {
      const p = partialDate(typed.trim().replace(/^(\d{1,2}\/\d{1,2}\/)(\d{2})$/, (_, a: string, y: string) => `${a}20${y}`));
      if (!p) return setErr(t('teeth.dateBad'));
      if (p > today) return setErr(t('teeth.dateFuture'));
      on = p;
    }
    if (!done.length && when === 'today') return setErr(t('teeth.pickOne'));
    const r = rxKind ? readRx(right) : undefined;
    const l = rxKind ? readRx(left) : undefined;
    if (r === 'bad' || l === 'bad') return setErr(t('teeth.rxBad'));
    const pr = pR ? Number(pR) : undefined;
    const pl = pL ? Number(pL) : undefined;
    if ((pr != null && !(pr >= 5 && pr <= 60)) || (pl != null && !(pl >= 5 && pl <= 60))) return setErr(t('teeth.pressureBad'));
    const nextOn = next && /^\d{4}-\d{2}-\d{2}$/.test(on) ? addMonths(on, next) : undefined;
    setBusy(true);
    try {
      const res = await saveDentalEyeVisit(personId, {
        area,
        on,
        done,
        doctor,
        found,
        where,
        rx: rxKind && (r || l) ? { kind: rxKind, right: r || undefined, left: l || undefined } : undefined,
        pressure: done.includes('pressure') && (pr != null || pl != null) ? { right: pr, left: pl } : undefined,
        next: nextOn,
      });
      onDone(
        t('teeth.saved') +
          (res.procedures ? t('teeth.savedProcs', { count: res.procedures }) : '') +
          (res.readings ? t('teeth.savedReads', { count: res.readings }) : '') +
          '.',
      );
    } catch (e) {
      setErr(t('teeth.saveFail', { why: e instanceof Error ? e.message : String(e) }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View testID={`teeth-form-${area}`} style={{ gap: 10, padding: 12, borderRadius: Radius.md, borderWidth: 1, borderColor: c.line, backgroundColor: c.glassFill }}>
      <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
        {t(area === 'dental' ? 'teeth.formDental' : 'teeth.formEye')}
      </Text>
      <Text style={[Type.subheadline, { color: c.textSecondary }]}>{t('teeth.when')}</Text>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <ChoiceChip label={t('teeth.today')} selected={when === 'today'} onPress={() => setWhen('today')} testID="teeth-when-today" />
        <ChoiceChip label={t('teeth.thisWeek')} selected={when === 'other'} onPress={() => setWhen('other')} testID="teeth-when-other" />
      </View>
      {when === 'other' ? box(t('teeth.when'), typed, setTyped, { ph: t('teeth.datePh'), id: 'teeth-date', grow: true }) : null}
      <Text style={[Type.subheadline, { color: c.textSecondary }]}>{t('teeth.whatDone')}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {opts.map((x) => (
          <ChoiceChip key={x} testID={`teeth-done-${x}`} label={t(doneKey(area, x))} selected={done.includes(x)} onPress={() => toggle(x)} />
        ))}
      </View>
      {hasWork ? box(t('teeth.where'), where, setWhere, { id: 'teeth-where', grow: true }) : null}
      {rxKind ? (
        <View style={{ gap: 8 }}>
          <Text style={[Type.subheadline, { color: c.text, fontWeight: '600' }]}>{t(rxKind === 'contacts' ? 'teeth.rxTitleContacts' : 'teeth.rxTitleGlasses')}</Text>
          <Text style={[Type.footnote, { color: c.textSecondary }]}>{t('teeth.rxHelp')}</Text>
          {rxRow(`${t('teeth.rxRight')} (OD)`, right, setRight, 'r')}
          {rxRow(`${t('teeth.rxLeft')} (OS)`, left, setLeft, 'l')}
        </View>
      ) : null}
      {done.includes('pressure') ? (
        <View style={{ gap: 4 }}>
          <Text style={[Type.subheadline, { color: c.text, fontWeight: '600' }]}>{t('teeth.pressureTitle')}</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {box(`${t('teeth.rxRight')} (mmHg)`, pR, (x) => setPR(x.replace(/[^0-9]/g, '')), { num: true })}
            {box(`${t('teeth.rxLeft')} (mmHg)`, pL, (x) => setPL(x.replace(/[^0-9]/g, '')), { num: true })}
          </View>
        </View>
      ) : null}
      {doctors.length > 1 ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {doctors.map((n) => (
            <ChoiceChip key={n} label={n} selected={doctor === n} onPress={() => setDoctor(n)} />
          ))}
        </View>
      ) : null}
      {box(t('teeth.who'), doctor, setDoctor, { ph: t('teeth.whoPh'), id: 'teeth-who', grow: true })}
      {box(t('teeth.found'), found, setFound, { ph: t(area === 'dental' ? 'teeth.foundPhDental' : 'teeth.foundPhEye'), id: 'teeth-found', grow: true })}
      <Text style={[Type.subheadline, { color: c.textSecondary }]}>{t('teeth.nextQ')}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {([0, 3, 6, 12] as const).map((m) => (
          <ChoiceChip key={m} label={t(m === 0 ? 'teeth.nextUsual' : m === 3 ? 'teeth.next3' : m === 6 ? 'teeth.next6' : 'teeth.next12')} selected={next === m} onPress={() => setNext(m)} />
        ))}
      </View>
      {err ? (
        <Text accessibilityLiveRegion="polite" testID="teeth-err" style={[Type.subheadline, { color: c.danger }]}>
          {err}
        </Text>
      ) : null}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <ActionPill primary testID="teeth-save" label={busy ? t('teeth.saving') : t('teeth.save')} onPress={() => !busy && save()} />
        <ActionPill label={t('teeth.cancel')} onPress={onCancel} />
      </View>
    </View>
  );
}

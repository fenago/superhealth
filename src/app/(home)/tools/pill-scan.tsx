import AsyncStorage from '@/lib/store';
import { useRef, useState } from 'react';
import { Text, View } from 'react-native';

import { AIAnswer, AIGate, PhotoButtons, PhotoPreview, type Photo } from '@/components/ai-ui';
import { NextSteps } from '@/components/feature-ui';
import { Field, Label } from '@/components/tool-ui';
import { Button, Card, Chip, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { parseJSON, runAI, useAI } from '@/lib/ai';
import { addToMyMeds, niceName } from '@/lib/drug-lookup';
import { findInteractions, getLabel, type Hit } from '@/lib/fda-label';
import { success } from '@/lib/haptics';
import { drugRecalls, rxNormalize, type Recall } from '@/lib/health-apis';
import { noticeFromPill, settledFromPhoto, type Proposed } from '@/lib/ai-learn';
import { addFacts } from '@/lib/memory';
import { activeId } from '@/lib/people';
import { loadForm } from '@/lib/profile';
import { savePhoto } from '@/lib/repo/photos';
import { addReminder, askPermission, supported } from '@/lib/reminders';

type Bottle = {
  name?: string;
  strength?: string;
  directions?: string;
  times_per_day?: number | null;
  pills_per_dose?: number | null;
  quantity?: number | null;
  filled?: string | null;
  refills?: string | null;
  pharmacy?: string | null;
  plain?: string;
};

const PROMPT = `Read this photo of a pharmacy pill bottle label.
Reply with ONLY a JSON object, no other text:
{"name": medicine name as printed, "strength": e.g. "500 mg", "directions": the directions exactly as written, word for word,
 "times_per_day": number of times a day if the label says a fixed number, else null,
 "pills_per_dose": how many pills each time (e.g. "take 2 tablets" = 2) or null,
 "quantity": number of pills in the bottle or null, "filled": fill date as YYYY-MM-DD or null,
 "refills": refills left as written or null, "pharmacy": pharmacy name or null,
 "plain": the directions in very simple words}
Use null for anything you cannot read. Do not guess a name you cannot read.`;

const DAY = 86_400_000;

/** How often, always asked, never assumed (clinical.md, pill-scan Blocker). */
type Often = 'daily' | 'weekly' | 'prn' | 'other';
const OFTEN: { id: Often; key: MessageKey }[] = [
  { id: 'daily', key: 'safety.pillDaily' },
  { id: 'weekly', key: 'safety.pillWeekly' },
  { id: 'prn', key: 'safety.pillAsNeeded' },
  { id: 'other', key: 'safety.pillOther' },
];
const HOURS: Record<number, number[]> = { 1: [9], 2: [8, 20], 3: [8, 14, 20], 4: [8, 12, 16, 20] };
const WEEKDAYS = ['safety.wd1', 'safety.wd2', 'safety.wd3', 'safety.wd4', 'safety.wd5', 'safety.wd6', 'safety.wd7'] as const;

// Medicines that get no automatic dose reminders: a wrong schedule can be deadly. Ask the pharmacist instead.
// NEEDS PHARMACIST REVIEW (clinical.md, "What genuinely needs a licensed clinician", item 4).
const HIGH_ALERT =
  /methotrexate|trexall|otrexup|rasuvo|oxycodone|oxycontin|percocet|hydrocodone|norco|vicodin|morphine|fentanyl|tramadol|codeine|hydromorphone|dilaudid|oxymorphone|tapentadol|methadone|buprenorphine|suboxone|alprazolam|xanax|lorazepam|ativan|clonazepam|klonopin|diazepam|valium|temazepam|insulin|warfarin|coumadin|jantoven/i;

const clock = (h: number) => `${((h + 11) % 12) + 1} ${h < 12 ? 'AM' : 'PM'}`;
const clamp = (n: unknown, lo: number, hi: number, d: number) => {
  const x = Math.round(Number(n));
  return Number.isFinite(x) && x >= lo && x <= hi ? x : d;
};

/** One photo of a pill bottle: read it, let the person check it, then reminders, refill date, recalls and interactions. */
export default function PillScan() {
  const c = useTheme();
  const t = useT();
  const ai = useAI();
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [raw, setRaw] = useState('');
  const [b, setB] = useState<Bottle | null>(null);
  /** What this read proposed to the "I noticed" inbox; removed if the person saves it here. */
  const noticed = useRef<Proposed>([]);
  // The confirm step: what was read, editable, plus how often (never assumed).
  const [nameIn, setNameIn] = useState('');
  const [strengthIn, setStrengthIn] = useState('');
  const [often, setOften] = useState<Often | null>(null);
  const [perDay, setPerDay] = useState(1);
  const [each, setEach] = useState(1);
  const [weekday, setWeekday] = useState(() => new Date().getDay() + 1);
  const [checkedName, setCheckedName] = useState('');
  const [official, setOfficial] = useState('');
  const [recalls, setRecalls] = useState<Recall[] | null>(null);
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [err, setErr] = useState('');
  const [done, setDone] = useState('');
  const [saving, setSaving] = useState(false);
  const [now0] = useState(() => Date.now());

  const read = async (p: Photo) => {
    setPhoto(p);
    setB(null);
    setRaw('');
    setErr('');
    setDone('');
    setRecalls(null);
    setHits(null);
    setOfficial('');
    setOften(null);
    try {
      const out = await runAI([{ type: 'image', path: p.uri, base64: p.base64 }, { type: 'text', text: PROMPT }], setRaw);
      const j = parseJSON<Bottle>(out);
      if (!j?.name) {
        setErr('Couldn’t read the bottle clearly. Turn it so the label faces you, in good light, and try again.');
        return;
      }
      setB(j);
      noticeFromPill(activeId(), { name: niceName(j.name), strength: j.strength })
        .then((r) => (noticed.current = r))
        .catch(() => {});
      setNameIn(niceName(j.name));
      setStrengthIn(j.strength ?? '');
      setPerDay(clamp(j.times_per_day, 1, 4, 1));
      setEach(clamp(j.pills_per_dose, 1, 3, 1));
      success();
      check(niceName(j.name));
    } catch (e: any) {
      setErr(e?.message ?? 'Something went wrong.');
    }
  };

  /** Official name, FDA recalls and label interactions with the medicines already on file. */
  const check = async (name: string) => {
    setCheckedName(name);
    setRecalls(null);
    setHits(null);
    setOfficial('');
    const rx = await rxNormalize(name).catch(() => null);
    const generic = rx?.ingredients[0] ?? name;
    if (rx) setOfficial(rx.name);
    drugRecalls(generic, 3)
      .then(setRecalls)
      .catch(() => setRecalls([]));
    const f = await loadForm();
    const mine = (f?.meds ?? '')
      .split(/[,;\n]/)
      .map((s) => s.trim())
      .filter((s) => s && !s.toLowerCase().includes(generic.toLowerCase().split(' ')[0]));
    if (!mine.length) return setHits([]);
    const labels = (await Promise.all([generic, ...mine.slice(0, 8)].map((m) => getLabel(m).catch(() => null)))).filter((l) => !!l);
    setHits(findInteractions(labels).filter((h) => h.a === generic || h.b === generic));
  };

  const name = nameIn.trim();
  const strength = strengthIn.trim();
  const highAlert = HIGH_ALERT.test(`${name} ${official}`);
  const mtxDaily = often === 'daily' && /methotrexate|trexall|otrexup|rasuvo/i.test(`${name} ${official}`);
  // Dose reminders only for a plain fixed schedule and a medicine that isn't high-alert.
  const remind: 'daily' | 'weekly' | null = !highAlert && (often === 'daily' || often === 'weekly') ? often : null;
  const hours = HOURS[perDay] ?? [9];
  const pillsPerDay = often === 'daily' ? perDay * each : often === 'weekly' ? each / 7 : 0;
  const filled = b?.filled ? Date.parse(b.filled) : NaN;
  const runsOut = b?.quantity && pillsPerDay > 0 ? (isNaN(filled) ? now0 : filled) + Math.floor(b.quantity / pillsPerDay) * DAY : null;

  const reminderText =
    remind === 'daily'
      ? t('safety.pillEveryDayAt', { times: hours.map(clock).join(', ') })
      : remind === 'weekly'
        ? t('safety.pillEveryWeekAt', { day: t(WEEKDAYS[weekday - 1]), time: clock(9) })
        : '';
  const noRemindWhy = mtxDaily
    ? t('safety.pillMtxWarn')
    : highAlert
      ? t('safety.pillHighAlert')
      : often === 'prn'
        ? t('safety.pillNoReminders')
        : often === 'other'
          ? t('safety.pillAskPharmacist')
          : '';

  /** After the person confirms: My list, reminders that fit how often they take it, refill tracking and memory. */
  const setUp = async () => {
    if (!b || !often || !name) return;
    setSaving(true);
    if (name.toLowerCase() !== checkedName.toLowerCase()) check(name);
    const parts: string[] = [];
    await addToMyMeds(name);
    parts.push(t('safety.pillDoneAdded'));
    const title = `${name}${strength ? ' ' + strength : ''}`;
    if (supported && (remind || runsOut) && (await askPermission())) {
      if (remind === 'daily') {
        for (const h of hours) await addReminder({ title: `Take ${title}`, repeat: 'daily', hour: h, minute: 0 });
        parts.push(hours.length === 1 ? t('safety.pillDoneDaily1') : t('safety.pillDoneDaily', { count: hours.length }));
      } else if (remind === 'weekly') {
        await addReminder({ title: `Take ${title}`, repeat: 'weekly', weekday, hour: 9, minute: 0 });
        parts.push(t('safety.pillDoneWeekly'));
      }
      if (runsOut && (await addRefill(name, b.quantity ?? 0, pillsPerDay, filled, runsOut))) parts.push(t('safety.pillDoneRefill'));
    }
    await settledFromPhoto(noticed.current).catch(() => {});
    noticed.current = [];
    await addFacts([{ kind: 'med', text: `${title}${b.directions ? ': ' + b.directions : ''}` }], 'scan');
    // Keep the bottle photo: it shows next to this medicine and in You → Documents and photos.
    if (photo) await savePhoto(activeId(), photo.uri, 'pill_bottle', { medName: name, label: title });
    import('@/lib/widget-sync').then((m) => m.syncWidgets()).catch(() => {});
    setSaving(false);
    setDone(t('safety.pillDone', { parts: parts.join(', ') }));
    success();
  };

  return (
    <Screen noTopInset>
      <AIGate>
        <Muted>Take one photo of the label on your pill bottle. Super Health reads it, you check it, and then it can set reminders and a refill date, and check for FDA recalls and problems with your other medicines.</Muted>
        <PhotoButtons onPhoto={read} label="Photograph the bottle" />
        {photo ? <PhotoPreview uri={photo.uri} /> : null}
        {ai.busy && !b ? <AIAnswer text={raw ? 'Reading the label…' : ''} busy /> : null}
        {err ? <Muted style={{ color: c.danger }}>{err}</Muted> : null}

        {b ? (
          <Card testID="pill-result">
            <Text accessibilityRole="header" style={{ color: c.text, fontSize: 22, fontWeight: '700' }}>
              {t('safety.pillCheckTitle')}
            </Text>
            <Muted>{t('safety.pillCheckIntro')}</Muted>

            <View style={{ gap: 6 }}>
              <Label>{t('safety.pillName')}</Label>
              <Field testID="pill-name" accessibilityLabel={t('safety.pillName')} value={nameIn} onChangeText={setNameIn} editable={!done} />
            </View>
            {official && official.toLowerCase() !== name.toLowerCase() ? <Muted>Official name: {official}</Muted> : null}
            <View style={{ gap: 6 }}>
              <Label>{t('safety.pillStrength')}</Label>
              <Field testID="pill-strength" accessibilityLabel={t('safety.pillStrength')} value={strengthIn} onChangeText={setStrengthIn} editable={!done} />
            </View>

            {b.directions ? (
              <View testID="pill-label-says" style={{ gap: 2 }}>
                <Text style={{ color: c.textSecondary, fontSize: 15, fontWeight: '700' }}>{t('safety.pillLabelSays')}</Text>
                <Text style={{ color: c.text, fontSize: 17, lineHeight: 24, fontWeight: '600' }}>“{b.directions}”</Text>
              </View>
            ) : null}
            {b.plain ? (
              <View style={{ gap: 2 }}>
                <Text style={{ color: c.textSecondary, fontSize: 15, fontWeight: '700' }}>{t('safety.pillPlain')}</Text>
                <Text style={{ color: c.text, fontSize: 16, lineHeight: 23 }}>{b.plain}</Text>
              </View>
            ) : null}

            <Label>{t('safety.pillHowOften')}</Label>
            <View accessibilityRole="radiogroup" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {OFTEN.map((o) => (
                <Chip key={o.id} label={t(o.key)} selected={often === o.id} onPress={() => !done && setOften(o.id)} />
              ))}
            </View>

            {often === 'daily' && !highAlert ? (
              <>
                <Label>{t('safety.pillTimesPerDay')}</Label>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {[1, 2, 3, 4].map((n) => (
                    <Chip key={n} label={String(n)} selected={perDay === n} onPress={() => !done && setPerDay(n)} />
                  ))}
                </View>
              </>
            ) : null}
            {often === 'weekly' && !highAlert ? (
              <>
                <Label>{t('safety.pillWhichDay')}</Label>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {WEEKDAYS.map((k, i) => (
                    <Chip key={k} label={t(k)} selected={weekday === i + 1} onPress={() => !done && setWeekday(i + 1)} />
                  ))}
                </View>
              </>
            ) : null}
            {(often === 'daily' || often === 'weekly') && b.quantity ? (
              <>
                <Label>{t('safety.pillPillsEach')}</Label>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {[1, 2, 3].map((n) => (
                    <Chip key={n} label={String(n)} selected={each === n} onPress={() => !done && setEach(n)} />
                  ))}
                </View>
              </>
            ) : null}

            {reminderText ? <Row label={t('safety.pillReminders')} value={reminderText} /> : null}
            {noRemindWhy ? (
              <Text testID="pill-no-reminders" style={{ color: mtxDaily ? c.danger : c.text, fontSize: 16, lineHeight: 23, fontWeight: mtxDaily ? '700' : '400' }}>
                {noRemindWhy}
              </Text>
            ) : null}
            {runsOut ? <Row label="Runs out about" value={new Date(runsOut).toLocaleDateString(undefined, { month: 'long', day: 'numeric' })} /> : null}
            {b.refills ? <Row label="Refills left" value={b.refills} /> : null}
            {b.pharmacy ? <Row label="Pharmacy" value={b.pharmacy} /> : null}

            {!often ? <Muted>{t('safety.pillChooseOften')}</Muted> : null}
            <Button
              testID="pill-confirm"
              title={done ? t('safety.pillAllSet') : saving ? t('safety.pillSettingUp') : t('safety.pillConfirm')}
              variant={often && name ? 'primary' : 'ghost'}
              onPress={() => !saving && !done && often && name && setUp()}
            />
            {done ? <Text style={{ color: c.text, fontSize: 15 }}>{done}</Text> : null}
          </Card>
        ) : null}

        {b ? (
          <Card>
            <Text style={{ color: c.text, fontSize: 17, fontWeight: '700' }}>Safety checks</Text>
            {recalls === null ? <Muted>Checking FDA recalls…</Muted> : recalls.length ? null : <Muted>No FDA recalls found for this medicine.</Muted>}
            {recalls?.map((r) => (
              <View key={r.date + r.product} style={{ gap: 2 }}>
                <Text style={{ color: c.danger, fontWeight: '700' }}>
                  FDA recall {r.date} · {r.classification}
                </Text>
                <Text style={{ color: c.text, fontSize: 14 }}>{r.reason}</Text>
                <Muted>{r.firm}. Check the maker and lot number on your bottle with your pharmacist before you stop anything.</Muted>
              </View>
            ))}
            {hits === null ? <Muted>Checking against your other medicines…</Muted> : hits.length ? null : <Muted>{t('safety.pillNoInteractions')}</Muted>}
            {hits?.map((h) => (
              <View key={h.a + h.b} style={{ gap: 2 }}>
                <Text style={{ color: h.serious ? c.danger : c.text, fontWeight: '700' }}>
                  {h.a} and {h.b}
                </Text>
                <Muted>“{h.quote}”</Muted>
              </View>
            ))}
            <Text style={{ color: c.textSecondary, fontSize: 12 }}>From the FDA’s public databases. Only the medicine names are sent. Ask your pharmacist before changing how you take anything.</Text>
          </Card>
        ) : null}
      </AIGate>
      <NextSteps id="pillscan" />
    </Screen>
  );
}

/** A refill reminder 5 days before the bottle runs out, tracked in Refills. False if that day has passed. */
async function addRefill(name: string, count: number, perDay: number, filled: number, runsOut: number): Promise<boolean> {
  if (runsOut - 5 * DAY <= Date.now()) return false;
  const d = new Date(runsOut - 5 * DAY);
  d.setHours(10, 0, 0, 0);
  const rems = await addReminder({ title: `Refill ${name}: about 5 days left`, repeat: 'once', hour: 10, minute: 0, date: d.getTime() });
  const list = JSON.parse((await AsyncStorage.getItem('hsl-refills')) ?? '[]');
  list.push({ id: String(Date.now()), name, count, perDay, filled: isNaN(filled) ? Date.now() : filled, reminderId: rems[rems.length - 1]?.id });
  await AsyncStorage.setItem('hsl-refills', JSON.stringify(list));
  return true;
}

function Row({ label, value }: { label: string; value: string }) {
  const c = useTheme();
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
      <Text style={{ color: c.textSecondary, fontSize: 15 }}>{label}</Text>
      <Text style={{ color: c.text, fontSize: 15, fontWeight: '600', flexShrink: 1, textAlign: 'right' }}>{value}</Text>
    </View>
  );
}

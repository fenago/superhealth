import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';

import { NextSteps } from '@/components/feature-ui';
import { AIAnswer, AIGate, PhotoButtons, PhotoPreview, pickPhoto, type Photo } from '@/components/ai-ui';
import { TechniqueLink } from '@/components/technique-link';
import { Button, Card, Muted, Pill, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { aiReady, parseJSON, runAI, useAI } from '@/lib/ai';
import { addToMyMeds, listRows, niceName } from '@/lib/drug-lookup';
import Engine from '@/lib/engine';
import { success } from '@/lib/haptics';
import { useLang } from '@/lib/i18n';
import { deviceFromText } from '@/lib/technique';
import { sayOut } from '@/lib/voice-mode';

type Label = {
  name?: string;
  strength?: string;
  form?: string;
  directions?: string;
  times_per_day?: number | null;
  as_needed?: boolean | null;
  purpose?: string;
  warnings?: string[];
  quantity?: string;
  days_supply?: string;
  refills?: string;
  plain?: string;
};

// Same rule as the pill-bottle scan (pill-scan.tsx): no automatic dose reminders for these, a wrong schedule can be deadly.
// NEEDS PHARMACIST REVIEW. Keep in step with HIGH_ALERT in pill-scan.tsx.
const HIGH_ALERT =
  /methotrexate|trexall|otrexup|rasuvo|oxycodone|oxycontin|percocet|hydrocodone|norco|vicodin|morphine|fentanyl|tramadol|codeine|hydromorphone|dilaudid|oxymorphone|tapentadol|methadone|buprenorphine|suboxone|alprazolam|xanax|lorazepam|ativan|clonazepam|klonopin|diazepam|valium|temazepam|insulin|warfarin|coumadin|jantoven/i;
const AS_NEEDED = /as needed|if needed|when needed|\bprn\b|needed for/i;
const NOT_FIXED = /week|every other day|monthly|as directed|before (sex|activity)/i;

const PROMPT = `Read this photo of a medicine label, pharmacy bottle or box.
Reply with ONLY a JSON object, no other text:
{"name": generic or brand name, "strength": e.g. "20 mg", "form": e.g. "tablet",
 "directions": the directions exactly as written,
 "times_per_day": number of times a day if the label says a fixed number, else null,
 "as_needed": true if the directions say "as needed", "if needed", "when needed" or "PRN", else false,
 "purpose": what this medicine is often used for, in plain words, "warnings": [short warnings from the label],
 "quantity": e.g. "30 tablets" or null, "days_supply": e.g. "30" or null, "refills": e.g. "2" or null,
 "plain": the directions rewritten in very simple words for someone who reads at a 5th-grade level}
Use null for anything you cannot read. Do not guess a name you cannot read.`;

/** Photo of a medicine label → name, dose, directions in plain words, warnings. */
export default function LabelReader() {
  const c = useTheme();
  const t = useT();
  const ai = useAI();
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [raw, setRaw] = useState('');
  const [label, setLabel] = useState<Label | null>(null);
  const [err, setErr] = useState('');
  const [added, setAdded] = useState(false);
  const { lang } = useLang();
  // Opened by hands-free voice ("Read this label"): open the camera, then read the label out loud.
  const { voice } = useLocalSearchParams<{ voice?: string }>();
  const byVoice = voice === '1';
  const opened = useRef(false);

  const read = async (p: Photo) => {
    setPhoto(p);
    setLabel(null);
    setRaw('');
    setErr('');
    setAdded(false);
    try {
      const out = await runAI([{ type: 'image', path: p.uri, base64: p.base64 }, { type: 'text', text: PROMPT }], setRaw);
      const j = parseJSON<Label>(out);
      if (j?.name) {
        setLabel(j);
        success();
        if (byVoice) sayOut(labelWords(j), lang);
      } else {
        setErr('Couldn’t read the label clearly. Try again in good light, close up, with the words flat and in focus.');
        if (byVoice) sayOut(t('voice.notHeard'), lang);
      }
    } catch (e: any) {
      setErr(e?.message ?? 'Something went wrong.');
    }
  };

  const labelWords = (j: Label) =>
    [
      t('voice.labelIs', { name: [niceName(j.name ?? ''), j.strength].filter(Boolean).join(' ') }),
      j.plain || j.directions ? t('voice.labelHow', { how: (j.plain || j.directions)!.trim() }) : '',
      j.warnings?.length ? t('voice.labelWarn', { list: j.warnings.slice(0, 3).join('. ') }) : '',
      t('voice.labelCheck'),
    ]
      .filter(Boolean)
      .join(' ');

  useEffect(() => {
    if (!byVoice || opened.current || !aiReady(ai)) return;
    opened.current = true;
    pickPhoto('camera').then((p) => p && read(p));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [byVoice, ai.status, ai.engine]);

  const name = label?.name ? niceName(label.name) : '';
  const device = label ? deviceFromText(`${label.name ?? ''} ${name}`, label.form ?? '') : null;
  const mm = name ? Engine.matchMeds(name) : null;
  const rows = name ? listRows(name) : [];
  const n = typeof label?.times_per_day === 'number' ? Math.round(label.times_per_day) : 0;
  const dirs = `${label?.directions ?? ''} ${label?.plain ?? ''}`;
  // Daily reminders only for a plain fixed daily schedule (B-027): not "as needed", not weekly, not high-alert.
  const remindWhy = !label
    ? ''
    : HIGH_ALERT.test(`${name} ${label.name ?? ''}`)
      ? t('safety.pillHighAlert')
      : label.as_needed || AS_NEEDED.test(dirs)
        ? t('medicine.labelAsNeeded')
        : n < 1 || n > 4 || NOT_FIXED.test(dirs)
          ? t('safety.pillAskPharmacist')
          : '';

  return (
    <Screen noTopInset>
      <AIGate>
        <Muted>Take a clear photo of the label on a pill bottle or medicine box. Super Health reads it and explains it in plain words.</Muted>
        <PhotoButtons onPhoto={read} label="Photograph a label" />
        {photo ? <PhotoPreview uri={photo.uri} /> : null}
        {ai.busy && !label ? <AIAnswer text={raw ? 'Reading the label…' : ''} busy /> : null}
        {err ? <Muted style={{ color: c.danger }}>{err}</Muted> : null}

        {label ? (
          <Card testID="label-result">
            <Text style={{ color: c.text, fontSize: 22, fontWeight: '800' }}>{name}</Text>
            <Muted>{[label.strength, label.form].filter(Boolean).join(' · ')}</Muted>
            {label.plain ? (
              <View style={{ backgroundColor: c.primarySoft, borderRadius: 10, padding: 12, gap: 4 }}>
                <Text style={{ color: c.text, fontWeight: '800' }}>How to take it</Text>
                <Text style={{ color: c.text, fontSize: 16, lineHeight: 23 }}>{label.plain}</Text>
              </View>
            ) : null}
            {label.directions ? <Muted>Label says: “{label.directions}”</Muted> : null}
            {label.purpose ? (
              <Text style={{ color: c.text, fontSize: 15 }}>
                <Text style={{ fontWeight: '700' }}>{t('medicine.labelOftenUsed')} </Text>
                {label.purpose}
              </Text>
            ) : null}
            {label.warnings?.length ? (
              <View style={{ gap: 2 }}>
                <Text style={{ color: c.danger, fontWeight: '800' }}>Warnings</Text>
                {label.warnings.map((w) => (
                  <Text key={w} style={{ color: c.text, fontSize: 14.5 }}>
                    • {w}
                  </Text>
                ))}
              </View>
            ) : null}
            {label.quantity || label.refills ? (
              <Muted>
                {[label.quantity && `Quantity: ${label.quantity}`, label.days_supply && `${label.days_supply}-day supply`, label.refills && `Refills: ${label.refills}`]
                  .filter(Boolean)
                  .join(' · ')}
              </Muted>
            ) : null}
            {mm?.found.length ? <Text style={{ color: c.text, fontWeight: '700' }}>In Super Health: {mm.found.map((x) => Engine.MEDS[x.k].label).join(', ')}</Text> : null}
            {rows.map((r) => (
              <View key={r[1]} style={{ flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <Text style={{ color: c.text, fontSize: 14.5, flexShrink: 1 }}>{r[1]}</Text>
                <Pill kind={'r-' + r[3]} label={r[3]} />
              </View>
            ))}
            <Button
              title={added ? 'Added to My list ✓' : 'Add to my medicines'}
              onPress={async () => {
                await addToMyMeds(name);
                success();
                setAdded(true);
              }}
            />
            {remindWhy ? (
              <Text testID="label-no-reminder" style={{ color: c.text, fontSize: 15, lineHeight: 21 }}>
                {remindWhy}
              </Text>
            ) : (
              <Button
                title={n > 1 ? `Set ${n} daily reminders` : 'Set a daily reminder'}
                variant="ghost"
                onPress={() => router.push({ pathname: '/tools/reminders', params: { title: `Take ${name}${label.strength ? ' ' + label.strength : ''}`, repeat: 'daily' } })}
              />
            )}
            {device ? <TechniqueLink device={device} /> : null}
            <Text style={{ color: c.textSecondary, fontSize: 12 }}>✨ Read by AI. Always follow the label and your pharmacist. Ask them if anything here doesn’t match.</Text>
          </Card>
        ) : null}
      </AIGate>
      <NextSteps id="label" />
    </Screen>
  );
}

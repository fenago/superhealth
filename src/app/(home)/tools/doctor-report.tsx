import AsyncStorage from '@/lib/store';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { NextSteps } from '@/components/feature-ui';
import { Field, Label } from '@/components/tool-ui';
import { Button, Card, Chip, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { COND } from '@/lib/ai';
import Engine from '@/lib/engine';
import { healthAvailable, readHealth } from '@/lib/health';
import { healthName } from '@/lib/platform-words';
import { escapeHTML as e, PDF_CSS, savePDF } from '@/lib/pdf';
import { loadForm, toProfile } from '@/lib/profile';
import { PersonSwitcher } from '@/components/person-switcher';
import { usePeople } from '@/lib/people';
import { bpBand, loadReadings } from '@/lib/readings';
import { useT, type MessageKey } from '@/i18n';

const PARTS: [string, MessageKey][] = [
  ['about', 'toolsa.reportPartAbout'],
  ['meds', 'toolsa.reportPartMeds'],
  ['labs', 'toolsa.reportPartLabs'],
  ['home', 'toolsa.reportPartHome'],
  ['health', 'toolsa.reportPartHealth'],
  ['visits', 'toolsa.reportPartVisits'],
  ['asks', 'toolsa.reportPartAsks'],
];

/** One-page report to hand or send to a doctor: everything in one place, made on the phone. */
export default function DoctorReport() {
  const c = useTheme();
  const t = useT();
  const [on, setOn] = useState<string[]>(PARTS.map((p) => p[0]));
  const [questions, setQuestions] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const { people, active } = usePeople();
  const person = people.find((p) => p.id === active)!;
  const shownName = name || (person.id === 'me' ? '' : person.name);

  const make = async () => {
    setBusy(true);
    try {
      const f = await loadForm();
      const p = f ? toProfile(f) : null;
      const o = p ? Engine.plan(p) : null;
      const since = Date.now() - 30 * 86_400_000;
      const rd = (await loadReadings()).filter((r) => r.t >= since);
      const hs = on.includes('health') && healthAvailable() ? await readHealth().catch(() => null) : null;
      const visits: { date: number; summary: { plain?: string } }[] = JSON.parse((await AsyncStorage.getItem('hsl-visits')) ?? '[]');
      const sec: string[] = [];

      if (on.includes('about') && f) {
        const conds = f.on.filter((id) => COND[id]).map((id) => COND[id]);
        sec.push(`<h2>About me</h2><p>${e([f.age && `Age ${f.age}`, f.sex && (f.sex === 'F' ? 'Female' : 'Male')].filter(Boolean).join(', ') || '—')}</p>
<p><b>Conditions:</b> ${e(conds.join(', ') || 'none listed')}</p><p><b>Allergies:</b> ${e(f.allergy || 'none listed')}</p>`);
      }
      if (on.includes('meds') && f?.meds) sec.push(`<h2>Medicines I take</h2><p>${e(f.meds)}</p>`);
      if (on.includes('labs') && o?.labs.length)
        sec.push(`<h2>Lab results I entered</h2><table><tr><th>Test</th><th>Result</th><th>Meaning</th></tr>${o.labs.map((l) => `<tr><td>${e(l.name)}</td><td>${e(l.val)}</td><td>${e(l.label)}</td></tr>`).join('')}</table>`);
      if (on.includes('home') && rd.length) {
        const bp = rd.filter((r) => r.kind === 'bp');
        const g = rd.filter((r) => r.kind === 'glucose');
        let h = '<h2>Home readings, last 30 days</h2>';
        if (bp.length) {
          const a = [Math.round(bp.reduce((s, r) => s + r.sys!, 0) / bp.length), Math.round(bp.reduce((s, r) => s + r.dia!, 0) / bp.length)];
          h += `<p><b>Blood pressure:</b> ${bp.length} readings, average ${a[0]}/${a[1]} (${e(bpBand(a[0], a[1]).label.split('.')[0])}), highest ${Math.max(...bp.map((r) => r.sys!))}/${Math.max(...bp.map((r) => r.dia!))}</p>`;
          h += `<table><tr><th>Date</th><th>BP</th><th>Pulse</th></tr>${bp.slice(0, 20).map((r) => `<tr><td>${new Date(r.t).toLocaleString()}</td><td>${r.sys}/${r.dia}</td><td>${r.pulse ?? ''}</td></tr>`).join('')}</table>`;
        }
        if (g.length) h += `<p><b>Blood sugar:</b> ${g.map((r) => `${r.mgdl}${r.fasting ? ' (fasting)' : ''} on ${new Date(r.t).toLocaleDateString()}`).join('; ')}</p>`;
        sec.push(h);
      }
      if (hs) {
        const items = [
          hs.stepsToday != null && `Steps today: ${hs.stepsToday.toLocaleString()}`,
          hs.restingHeartRate && `Resting heart rate: ${Math.round(hs.restingHeartRate.value)} bpm`,
          hs.sleepHours != null && `Sleep last night: ${hs.sleepHours.toFixed(1)} hours`,
          hs.weight && `Weight: ${Math.round(hs.weight.value)} lb`,
        ].filter(Boolean);
        if (items.length) sec.push(`<h2>From ${healthName()}</h2><p>${e(items.join(' · '))}</p>`);
      }
      if (on.includes('visits') && visits.length) sec.push(`<h2>Recent visits</h2>${visits.slice(0, 3).map((v) => `<p><b>${new Date(v.date).toLocaleDateString()}:</b> ${e(v.summary.plain ?? '')}</p>`).join('')}`);
      if (on.includes('asks') && o && p) {
        const top = Engine.top5(o, p);
        if (top.length) sec.push(`<h2>Things I’d like to discuss</h2><ul>${top.map((x) => `<li>${e(x.r[1])}${x.why ? ` <small>(${e(x.why)})</small>` : ''}</li>`).join('')}</ul>`);
      }
      if (questions.trim()) sec.push(`<h2>My questions</h2><ul>${questions.split('\n').filter((q) => q.trim()).map((q) => `<li>${e(q)}</li>`).join('')}</ul>`);

      const html = `<html><head><meta charset="utf-8"><style>${PDF_CSS}</style></head><body>
<h1>Health summary${shownName ? ' — ' + e(shownName) : ''}</h1><small>${new Date().toLocaleDateString()} · prepared by the patient with the Super Health app. Information entered by the patient; please confirm.</small>
${sec.join('\n') || '<p>No information yet. Fill in My list first.</p>'}
</body></html>`;
      await savePDF(html, 'Health summary');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen noTopInset>
      <Muted>{t('toolsa.reportIntro')}</Muted>
      <PersonSwitcher compact />
      <Card>
        <Label>{t('toolsa.reportInclude')}</Label>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {PARTS.map(([k, l]) => (
            <Chip key={k} label={t(l)} selected={on.includes(k)} onPress={() => setOn(on.includes(k) ? on.filter((x) => x !== k) : [...on, k])} />
          ))}
        </View>
        <Label>{t('toolsa.reportName')}</Label>
        <Field value={name} onChangeText={setName} placeholder={person.id === 'me' ? t('toolsa.reportNamePlaceholder') : person.name} />
        <Label>{t('toolsa.reportQuestions')}</Label>
        <Field value={questions} onChangeText={setQuestions} multiline placeholder={t('toolsa.reportQuestionsPlaceholder')} />
        <Button title={busy ? t('toolsa.reportMaking') : t('toolsa.reportMake')} onPress={make} testID="report-go" />
      </Card>
      <Text style={{ color: c.textSecondary, fontSize: 12.5 }}>{t('toolsa.reportTip')}</Text>
      <NextSteps id="report" />
    </Screen>
  );
}

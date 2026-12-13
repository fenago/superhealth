import { router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Switch, Text, TextInput, View } from 'react-native';

import { ActionPill, BloodTypePicker, ChoiceChip } from '@/components/care-ui';
import { FoundList } from '@/components/found-list';
import { GlassButton, GlassCard } from '@/components/glass';
import { Screen } from '@/components/ui';
import { Radius, Type } from '@/constants/theme';
import { bloodWords } from '@/data/blood-types';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { addDoctor, ROLES, setPrimary, updateDoctor, type Role } from '@/lib/care-team';
import { extractFacts, type Found } from '@/lib/extract';
import { useLang } from '@/lib/i18n';
import { usePeople } from '@/lib/people';
import { finishCheckIn, scheduleReminder, type CheckQ } from '@/lib/profile-checkin';
import { useCare } from '@/lib/use-care';
import { editRow, markStopped, removeRow, saveFound } from '@/lib/you';

type Answer = { text?: string; yes?: boolean; pick?: string };

/**
 * "6 quick questions to fine-tune your profile": one question at a time (skip any), then a review of
 * what will be saved. Direct answers (a phone, a role, "stopped taking it") update that row; free
 * answers are read for facts and shown with switches before anything is saved.
 */
export default function CheckIn() {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const { active } = usePeople();
  const { care } = useCare(active);
  // Frozen when first loaded: saving a blood type mid-way must not reshuffle the questions.
  const [qs, setQs] = useState<CheckQ[] | null>(null);
  const questions = qs ?? care?.questions ?? [];
  const freeze = () => {
    if (!qs) setQs(questions);
  };
  const [i, setI] = useState(0);
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const [found, setFound] = useState<Found[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');
  const [remind, setRemind] = useState(true);

  if (!care) return <Screen noTopInset>{[<ActivityIndicator key="l" />]}</Screen>;
  const q = questions[i];
  const set = (a: Answer) => {
    freeze();
    setAnswers((all) => ({ ...all, [q.id]: { ...all[q.id], ...a } }));
  };
  const a = q ? answers[q.id] ?? {} : {};
  const input = { borderWidth: 0.5, borderColor: c.glassStroke, backgroundColor: c.glassFill, borderRadius: Radius.control, paddingHorizontal: 14, paddingVertical: 12, fontSize: 17, color: c.text } as const;

  /** Free text answers, each with its question so the reader knows what "yes, CVS" means. */
  const review = async () => {
    setBusy(true);
    const free = questions
      .filter((x) => x.kind === 'text' && answers[x.id]?.text?.trim() && !x.id.startsWith('dose:'))
      // The answers only: a question in the text would be read as a fact without the AI.
      .map((x) => answers[x.id]!.text!.trim());
    try {
      const r = free.length ? await extractFacts(free.join('\n')) : { items: [] as Found[] };
      setFound(r.items);
    } catch {
      setFound([]);
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    setBusy(true);
    try {
      for (const x of questions) {
        const ans = answers[x.id];
        if (!ans) continue;
        const docId = x.target?.doctorId;
        if (x.kind === 'phone' && docId && ans.text?.trim()) await updateDoctor(active, docId, { phone: ans.text.trim() });
        if (x.kind === 'role' && docId && ans.pick) await updateDoctor(active, docId, { role: ans.pick as Role });
        if (x.kind === 'doctor' && ans.pick) await setPrimary(active, ans.pick);
        if (x.id.startsWith('still:') && ans.yes === false && x.target?.medId) await markStopped([x.target.medId]);
        if (x.id.startsWith('dose:') && x.target?.medId && ans.text?.trim()) await editRow('meds', x.target.medId, { dose_text: ans.text.trim() });
        if (x.id.startsWith('fact:') && ans.yes === false) await removeRow('loose', x.id.slice(5));
        if (x.id === 'pharmacy' && ans.text?.trim()) {
          // "I use the CVS on Main Street" → a pharmacy on the care team.
          const m = /\b(cvs|walgreens|walmart|publix|rite ?aid|costco|kroger|target|sam's club|winn-dixie|[A-Z][\w']+(?: [A-Z][\w']+)? (?:pharmacy|farmacia|famasi))\b/i.exec(ans.text);
          const name = m ? m[1].replace(/\b\w/g, (ch) => ch.toUpperCase()).replace(/^Cvs$/, 'CVS') : ans.text.trim().split(/[.,\n]/)[0].replace(/^(i use|i go to|uso|voy a)\s+(the\s+|la\s+)?/i, '').slice(0, 80);
          if (name && !care.pharmacy) await addDoctor(active, { name, kind: 'pharmacy', role: 'pharmacist', isPrimary: true }, 'interview');
        }
      }
      const n = found?.length ? await saveFound(active, found, { source: 'interview', ref: 'checkin', label: t('care.ciTitle'), insurance: (name) => (name ? t('you.tellInsHas', { text: name }) : t('you.tellInsNone')) }) : 0;
      await finishCheckIn(active, questions.map((x) => x.id), t('care.ciNotifTitle'), t('care.ciNotifBody'));
      const ok = remind ? await scheduleReminder(active, true, t('care.ciNotifTitle'), t('care.ciNotifBody')) : (await scheduleReminder(active, false, '', ''), true);
      setDone([n || Object.keys(answers).length ? t('care.ciSaved') : t('care.ciNothing'), ok ? '' : t('care.ciRemindOff')].filter(Boolean).join(' '));
    } finally {
      setBusy(false);
    }
  };

  if (done)
    return (
      <Screen noTopInset>
        <GlassCard key="done" gap={12}>
          <Text accessibilityLiveRegion="polite" style={[Type.title3, { color: c.text }]}>
            {done}
          </Text>
          <GlassButton title={t('care.everything')} onPress={() => router.back()} />
        </GlassCard>
      </Screen>
    );

  if (!questions.length)
    return (
      <Screen noTopInset>
        <Text key="none" style={[Type.body, { color: c.text }]}>
          {t('care.ciNothing')}
        </Text>
      </Screen>
    );

  if (found)
    return (
      <Screen noTopInset>
        <GlassCard key="review" gap={10}>
          <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>
            {t('care.ciReview')}
          </Text>
          <Text style={[Type.subheadline, { color: c.textSecondary }]}>{t('care.ciReviewSub')}</Text>
          {questions
            .filter((x) => x.kind !== 'text' || x.id.startsWith('dose:') || x.id === 'pharmacy')
            .filter((x) => answers[x.id])
            .map((x) => {
              const ans = answers[x.id]!;
              const line =
                x.kind === 'yesno'
                  ? `${t(x.text, x.vars)} ${ans.yes ? t('care.ciYes') : t('care.ciNo')}`
                  : x.kind === 'role'
                    ? t('care.ci_role', { name: x.vars.name ?? '', role: ans.pick ? t(`care.role_${ans.pick}` as MessageKey) : '' })
                    : x.kind === 'doctor'
                      ? t('care.ci_primary', { name: care.doctors.find((d) => d.id === ans.pick)?.name ?? '' })
                      : x.id === 'pharmacy'
                        ? t('care.ci_pharmacy', { name: ans.text ?? '' })
                        : x.kind === 'blood'
                        ? ''
                        : `${x.vars.name ?? x.vars.med ?? ''}: ${ans.text ?? ''}`;
              return line ? (
                <Text key={x.id} style={[Type.body, { color: c.text }]}>
                  • {line}
                </Text>
              ) : null;
            })}
          {found.length ? <FoundList items={found} onChange={setFound} /> : null}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Text style={[Type.body, { color: c.text, flex: 1 }]}>{t('care.ciRemind')}</Text>
            <Switch value={remind} onValueChange={setRemind} accessibilityLabel={t('care.ciRemind')} trackColor={{ true: c.primary }} />
          </View>
          <GlassButton testID="ci-save" title={t('care.ciSave')} loading={busy} onPress={save} />
        </GlassCard>
      </Screen>
    );

  return (
    <Screen noTopInset>
      <Text key="of" style={[Type.subheadline, { color: c.textSecondary }]}>
        {t('care.ciOf', { n: i + 1, total: questions.length })}
      </Text>
      <GlassCard key={`q-${q.id}`} gap={12} testID="ci-question">
        <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>
          {t(q.text, q.vars)}
        </Text>
        {q.help && q.kind !== 'blood' ? <Text style={[Type.footnote, { color: c.textSecondary }]}>{t(q.help)}</Text> : null}
        {q.kind === 'text' || q.kind === 'phone' ? (
          <TextInput
            testID="ci-answer"
            value={a.text ?? ''}
            onChangeText={(v) => set({ text: v })}
            placeholder={q.kind === 'phone' ? t('care.ciPhone') : t('care.ciAnswerPh')}
            placeholderTextColor={c.textSecondary}
            accessibilityLabel={t(q.text, q.vars)}
            keyboardType={q.kind === 'phone' ? 'phone-pad' : 'default'}
            multiline={q.kind === 'text'}
            style={[input, q.kind === 'text' ? { minHeight: 88, textAlignVertical: 'top' } : null]}
          />
        ) : null}
        {q.kind === 'yesno' ? (
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <ChoiceChip label={t('care.ciYes')} selected={a.yes === true} onPress={() => set({ yes: true })} />
            <ChoiceChip label={t('care.ciNo')} selected={a.yes === false} onPress={() => set({ yes: false })} />
          </View>
        ) : null}
        {q.kind === 'role' ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {ROLES.filter((r) => r !== 'staff').map((r) => (
              <ChoiceChip key={r} label={t(`care.role_${r}` as MessageKey)} selected={a.pick === r} onPress={() => set({ pick: r })} />
            ))}
          </View>
        ) : null}
        {q.kind === 'doctor' ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {care.doctors.map((d) => (
              <ChoiceChip key={d.id} label={d.name} selected={a.pick === d.id} onPress={() => set({ pick: d.id })} />
            ))}
          </View>
        ) : null}
        {q.kind === 'blood' ? (
          <>
            <BloodTypePicker value={null} personId={active} onChange={(v) => set({ pick: v })} />
            <Text style={[Type.footnote, { color: c.textSecondary }]}>{bloodWords(lang).unknownTip}</Text>
          </>
        ) : null}
      </GlassCard>
      <View key="nav" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'space-between' }}>
        {i > 0 ? <ActionPill label={t('care.ciBack')} onPress={() => setI(i - 1)} /> : <View />}
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <ActionPill
            label={t('care.ciSkip')}
            onPress={() => {
              freeze();
              setAnswers((all) => {
                const { [q.id]: _, ...rest } = all;
                return rest;
              });
              if (i + 1 < questions.length) setI(i + 1);
              else review();
            }}
          />
          <ActionPill
            primary
            testID="ci-next"
            label={busy ? t('care.ciReading') : t('care.ciNext')}
            onPress={() => {
              freeze();
              if (i + 1 < questions.length) setI(i + 1);
              else review();
            }}
          />
        </View>
      </View>
    </Screen>
  );
}

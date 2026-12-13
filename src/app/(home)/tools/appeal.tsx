import { useState } from 'react';
import { Text, View } from 'react-native';

import { NextSteps } from '@/components/feature-ui';
import { AIAnswer, AIGate, PhotoButtons, PhotoPreview, type Photo } from '@/components/ai-ui';
import { Bullets, Field, Label, LetterCard, Links, langLine, useAIJson } from '@/components/tool-ui';
import { Button, Card, Chip, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { listContext } from '@/lib/ai';
import { useLang } from '@/lib/i18n';
import { ANY_INPUT_LANGUAGE } from '@/lib/ai-language';
import { translate, useT, type MessageKey } from '@/i18n';

type Denial = { plan?: string; what?: string; reason?: string; reason_plain?: string; deadline?: string; claim?: string; appeal_tips?: string[] };

const KINDS: MessageKey[] = ['toolsa.appealKindMedicine', 'toolsa.appealKindTest', 'toolsa.appealKindSurgery', 'toolsa.appealKindHospital', 'toolsa.appealKindSpecialist', 'toolsa.appealKindOther'];

/** Insurance denial → plain explanation and an appeal letter. */
export default function AppealScreen() {
  const c = useTheme();
  const { lang } = useLang();
  const t = useT();
  const ai = useAIJson<Denial>();
  const letter = useAIJson<unknown>();
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [kind, setKind] = useState(KINDS[0]);
  const [why, setWhy] = useState('');
  const [text, setText] = useState('');

  const read = (p: Photo) => {
    setPhoto(p);
    ai.run(
      [
        { type: 'image', path: p.uri, base64: p.base64 },
        {
          type: 'text',
          text: `This is a photo of a US health insurance denial letter. ${ANY_INPUT_LANGUAGE} Reply with ONLY JSON:
{"plan": insurer name, "what": what was denied, "reason": the reason as written, "reason_plain": the reason in very plain words,
 "deadline": the appeal deadline if shown, "claim": claim or reference number if shown,
 "appeal_tips":[3-5 tips specific to this reason, e.g. ask the doctor for a letter of medical necessity, ask for the plan's clinical criteria, request a peer-to-peer review, ask for an expedited appeal if urgent]}
${langLine(lang)}`,
        },
      ],
      (d) => !!(d.what || d.reason),
      t('toolsa.appealReadErr'),
    );
  };

  const write = async () => {
    const ctx = await listContext();
    const out = await letter.runText([
      {
        type: 'text',
        text: `Write a clear, polite, firm first-level internal appeal letter to a US health insurer.
Denial details: ${JSON.stringify(ai.data ?? {})}
What was denied: ${translate(kind, 'en')}. Patient's own words about why they need it: ${why || 'not given'}.
Patient background (use only what helps): ${ctx || 'not given'}
Rules: under 350 words. Use [Your name], [Member ID], [Claim number], [Date of service], [Doctor's name] placeholders where needed. Ask for: a full review, a copy of the clinical criteria used, and all claim records. State that the doctor's letter of medical necessity is attached [attach]. Say that under the Affordable Care Act they have a right to an internal appeal and then an independent external review. If it sounds urgent, ask for an expedited (72-hour) appeal.
Reply with only the letter. ${langLine(lang)}`,
      },
    ]);
    setText(out);
  };

  const d = ai.data;
  return (
    <Screen noTopInset>
      <AIGate>
        <Muted>{t('toolsa.appealIntro')}</Muted>
        <PhotoButtons onPhoto={read} label={t('toolsa.appealPhoto')} />
        {photo ? <PhotoPreview uri={photo.uri} /> : null}
        {ai.busy ? <AIAnswer text={t('toolsa.appealReading')} busy /> : null}
        {ai.err ? <Muted style={{ color: c.danger }}>{ai.err}</Muted> : null}
        {d ? (
          <Card>
            <Text style={{ color: c.text, fontSize: 17, fontWeight: '800' }}>{d.what ?? t('toolsa.appealDeniedClaim')}</Text>
            {d.plan ? <Muted>{d.plan}{d.claim ? t('toolsa.appealClaim', { claim: d.claim }) : ''}</Muted> : null}
            {d.reason_plain ? <Text style={{ color: c.text, fontSize: 15.5, lineHeight: 22 }}>{t('toolsa.appealWhy', { reason: d.reason_plain })}</Text> : null}
            {d.deadline ? <Text style={{ color: c.danger, fontWeight: '800' }}>{t('toolsa.appealBy', { deadline: d.deadline })}</Text> : null}
            <Bullets title={t('toolsa.appealTips')} items={d.appeal_tips} />
          </Card>
        ) : null}
        <Card>
          <Label>{t('toolsa.appealWhatDenied')}</Label>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {KINDS.map((k) => (
              <Chip key={k} label={t(k)} selected={kind === k} onPress={() => setKind(k)} />
            ))}
          </View>
          <Label>{t('toolsa.appealWhyNeed')}</Label>
          <Field value={why} onChangeText={setWhy} multiline placeholder={t('toolsa.appealWhyPlaceholder')} />
          <Button title={letter.busy ? t('toolsa.writing') : t('toolsa.appealWrite')} onPress={write} />
        </Card>
        {letter.busy && !text ? <AIAnswer text={letter.raw} busy /> : null}
        {text ? <LetterCard title={t('toolsa.appealLetterTitle')} text={text} note={t('toolsa.appealLetterNote')} /> : null}
        <Card>
          <Bullets
            title={t('toolsa.appealRights')}
            items={[
              t('toolsa.appealRight180'),
              t('toolsa.appealRightExternal'),
              t('toolsa.appealRightUrgent'),
              t('toolsa.appealRightMedicaid'),
            ]}
          />
        </Card>
        <Links
          links={[
            [t('toolsa.appealLinkAppeal'), 'https://www.healthcare.gov/appeal-insurance-company-decision/'],
            [t('toolsa.appealLinkExternal'), 'https://www.healthcare.gov/appeal-insurance-company-decision/external-review/'],
            [t('toolsa.appealLinkPaf'), 'https://www.patientadvocate.org'],
          ]}
        />
      </AIGate>
      <NextSteps id="appeal" />
    </Screen>
  );
}

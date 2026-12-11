import { useState } from 'react';
import { Text, View } from 'react-native';

import { NextSteps } from '@/components/feature-ui';
import { AIAnswer, AIGate, PhotoButtons, PhotoPreview, type Photo } from '@/components/ai-ui';
import { Bullets, Field, Label, LetterCard, Links, langLine, useAIJson } from '@/components/tool-ui';
import { Button, Card, Chip, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { listContext } from '@/lib/ai';
import { useLang } from '@/lib/i18n';

type Denial = { plan?: string; what?: string; reason?: string; reason_plain?: string; deadline?: string; claim?: string; appeal_tips?: string[] };

const KINDS = ['A medicine', 'A test or scan', 'A surgery or procedure', 'A hospital stay', 'A specialist visit', 'Something else'];

/** Insurance denial → plain explanation and an appeal letter. */
export default function AppealScreen() {
  const c = useTheme();
  const { lang } = useLang();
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
          text: `This is a photo of a US health insurance denial letter. Reply with ONLY JSON:
{"plan": insurer name, "what": what was denied, "reason": the reason as written, "reason_plain": the reason in very plain words,
 "deadline": the appeal deadline if shown, "claim": claim or reference number if shown,
 "appeal_tips":[3-5 tips specific to this reason, e.g. ask the doctor for a letter of medical necessity, ask for the plan's clinical criteria, request a peer-to-peer review, ask for an expedited appeal if urgent]}
${langLine(lang)}`,
        },
      ],
      (d) => !!(d.what || d.reason),
      'Couldn’t read the letter. Try a flat, sharp photo of the page that gives the reason.',
    );
  };

  const write = async () => {
    const ctx = await listContext();
    const out = await letter.runText([
      {
        type: 'text',
        text: `Write a clear, polite, firm first-level internal appeal letter to a US health insurer.
Denial details: ${JSON.stringify(ai.data ?? {})}
What was denied: ${kind}. Patient's own words about why they need it: ${why || 'not given'}.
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
        <Muted>Insurance said no? Many denials are reversed on appeal, but most people never appeal. Photograph the denial letter, or just describe it, and Super Health writes the appeal for you.</Muted>
        <PhotoButtons onPhoto={read} label="Photograph the denial letter" />
        {photo ? <PhotoPreview uri={photo.uri} /> : null}
        {ai.busy ? <AIAnswer text="Reading the letter…" busy /> : null}
        {ai.err ? <Muted style={{ color: c.danger }}>{ai.err}</Muted> : null}
        {d ? (
          <Card>
            <Text style={{ color: c.text, fontSize: 17, fontWeight: '800' }}>{d.what ?? 'Denied claim'}</Text>
            {d.plan ? <Muted>{d.plan}{d.claim ? ` · claim ${d.claim}` : ''}</Muted> : null}
            {d.reason_plain ? <Text style={{ color: c.text, fontSize: 15.5, lineHeight: 22 }}>Why: {d.reason_plain}</Text> : null}
            {d.deadline ? <Text style={{ color: c.danger, fontWeight: '800' }}>Appeal by: {d.deadline}</Text> : null}
            <Bullets title="Tips for this denial" items={d.appeal_tips} />
          </Card>
        ) : null}
        <Card>
          <Label>What was denied?</Label>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {KINDS.map((k) => (
              <Chip key={k} label={k} selected={kind === k} onPress={() => setKind(k)} />
            ))}
          </View>
          <Label>Why do you need it? (your own words)</Label>
          <Field value={why} onChangeText={setWhy} multiline placeholder="e.g. My doctor says the cheaper medicine didn’t work and gave me side effects" />
          <Button title={letter.busy ? 'Writing…' : 'Write my appeal letter'} onPress={write} />
        </Card>
        {letter.busy && !text ? <AIAnswer text={letter.raw} busy /> : null}
        {text ? <LetterCard title="Insurance appeal letter" text={text} note="✨ Drafted by AI. Ask your doctor’s office for a letter of medical necessity to send with it. Send it before the deadline and keep a copy." /> : null}
        <Card>
          <Bullets
            title="Your rights"
            items={[
              'You usually have 180 days from the denial to file an internal appeal.',
              'If the internal appeal fails, you can ask for an independent external review. The insurer must accept the reviewer’s decision.',
              'If waiting could seriously harm your health, ask for an urgent (expedited) appeal. It must be decided within 72 hours.',
              'Medicaid and Medicare have their own appeal steps. The denial letter says which to use.',
            ]}
          />
        </Card>
        <Links
          links={[
            ['Appealing a health plan decision (HealthCare.gov)', 'https://www.healthcare.gov/appeal-insurance-company-decision/'],
            ['Ask for an external review (HealthCare.gov)', 'https://www.healthcare.gov/appeal-insurance-company-decision/external-review/'],
            ['Patient Advocate Foundation: free case help', 'https://www.patientadvocate.org'],
          ]}
        />
      </AIGate>
      <NextSteps id="appeal" />
    </Screen>
  );
}

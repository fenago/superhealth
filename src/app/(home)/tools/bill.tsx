import { useState } from 'react';
import { Text, View } from 'react-native';

import { NextSteps } from '@/components/feature-ui';
import { AIAnswer, AIGate, PhotoButtons, PhotoPreview, type Photo } from '@/components/ai-ui';
import { Bullets, Field, LetterCard, Links, langLine, useAIJson } from '@/components/tool-ui';
import { Button, Card, Chip, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { noticeFromBill } from '@/lib/ai-learn';
import { useLang } from '@/lib/i18n';
import { activeId } from '@/lib/people';

type Line = { item: string; code?: string; amount?: number; flag?: string };
type Bill = {
  kind?: 'bill' | 'eob' | 'other';
  provider?: string;
  date?: string;
  total?: number;
  insurance_paid?: number;
  you_owe?: number;
  lines?: Line[];
  red_flags?: string[];
  plain?: string;
  next_steps?: string[];
};

const PROMPT = `This is a photo of a US medical bill or an insurance Explanation of Benefits (EOB).
Reply with ONLY a JSON object:
{"kind":"bill"|"eob"|"other","provider":..., "date":..., "total": number, "insurance_paid": number or null, "you_owe": number or null,
 "lines":[{"item": plain-words name of the service, "code": CPT/HCPCS/revenue code if shown, "amount": number, "flag": short problem if any, else null}],
 "red_flags":[possible problems: duplicate charges, charges for things not received, "facility fee", upcoded visit level (99215/99285), out-of-network surprise bill (No Surprises Act), balance billing, charges after insurance should have paid, missing itemization],
 "plain": 2-3 sentences explaining this bill in very plain words,
 "next_steps":[3-5 practical steps, such as ask for an itemized bill, ask for financial assistance, ask for the cash/self-pay discount, ask for a payment plan with no interest]}
Use null when you can't read something. Never invent codes or amounts.`;

/** Medical bill or EOB photo → plain explanation, red flags, and a dispute letter. */
export default function BillScreen() {
  const c = useTheme();
  const { lang } = useLang();
  const ai = useAIJson<Bill>();
  const letter = useAIJson<unknown>();
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [notes, setNotes] = useState('');
  const [ask, setAsk] = useState<string[]>(['itemized']);
  const [text, setText] = useState('');

  const read = (p: Photo) => {
    setPhoto(p);
    setText('');
    ai.run(
      [{ type: 'image', path: p.uri, base64: p.base64 }, { type: 'text', text: PROMPT + '\n' + langLine(lang) }],
      (d) => !!d.lines?.length || d.total != null,
      'Couldn’t read the bill. Try again flat, in good light, one page at a time.',
    ).then((d) => {
      // Offer to remember the money worry (never the bill's details) in the "I noticed" inbox.
      if (d) noticeFromBill(activeId(), d).catch(() => {});
    });
  };

  const ASKS: [string, string][] = [
    ['itemized', 'An itemized bill with codes'],
    ['review', 'A review of the charges I flagged'],
    ['hold', 'Hold collections while this is reviewed'],
    ['aid', 'A financial assistance (charity care) application'],
    ['selfpay', 'The self-pay / cash discount'],
    ['plan', 'An interest-free payment plan'],
  ];

  const write = async () => {
    const b = ai.data;
    const out = await letter.runText([
      {
        type: 'text',
        text: `Write a short, polite, firm billing dispute letter from a patient to a US hospital or doctor's billing office.
Bill details: ${JSON.stringify(b)}
Patient notes: ${notes || 'none'}
The patient asks for: ${ASKS.filter(([k]) => ask.includes(k)).map(([, v]) => v).join('; ')}.
Rules: plain words, under 300 words. Use [Your name], [Account number], [Address], [Phone], [Date] placeholders. Mention their right to an itemized bill. If an out-of-network surprise bill is possible, mention the federal No Surprises Act. Ask them to put the account on hold from collections while it is reviewed. End with a request for a written reply within 30 days.
Reply with only the letter text. ${langLine(lang)}`,
      },
    ]);
    setText(out);
  };

  const b = ai.data;
  const money = (n?: number | null) => (n == null ? '—' : '$' + n.toLocaleString(undefined, { maximumFractionDigits: 2 }));

  return (
    <Screen noTopInset>
      <AIGate>
        <Muted>Photograph a medical bill or an insurance “Explanation of Benefits”. Super Health explains it in plain words, points out possible mistakes and writes a letter for you.</Muted>
        <Muted>Up to 80% of hospital bills have errors. You have the right to an itemized bill. Never pay a bill you don’t understand.</Muted>
        <PhotoButtons onPhoto={read} label="Photograph my bill" />
        {photo ? <PhotoPreview uri={photo.uri} /> : null}
        {ai.busy ? <AIAnswer text="Reading your bill…" busy /> : null}
        {ai.err ? <Muted style={{ color: c.danger }}>{ai.err}</Muted> : null}
        {b ? (
          <Card testID="bill-result">
            <Text style={{ color: c.text, fontSize: 18, fontWeight: '800' }}>{b.provider ?? (b.kind === 'eob' ? 'Explanation of Benefits' : 'Medical bill')}</Text>
            {b.date ? <Muted>{b.date}</Muted> : null}
            <View style={{ flexDirection: 'row', gap: 16, flexWrap: 'wrap' }}>
              <Text style={{ color: c.text }}>Total: <Text style={{ fontWeight: '800' }}>{money(b.total)}</Text></Text>
              <Text style={{ color: c.text }}>Insurance paid: <Text style={{ fontWeight: '800' }}>{money(b.insurance_paid)}</Text></Text>
              <Text style={{ color: c.text }}>You owe: <Text style={{ fontWeight: '800' }}>{money(b.you_owe)}</Text></Text>
            </View>
            {b.plain ? <Text style={{ color: c.text, fontSize: 15.5, lineHeight: 22 }}>{b.plain}</Text> : null}
            {b.lines?.map((l, i) => (
              <View key={i} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                <Text style={{ color: l.flag ? c.danger : c.text, fontSize: 14, flexShrink: 1 }}>
                  {l.flag ? '⚠️ ' : ''}
                  {l.item}
                  {l.code ? <Text style={{ color: c.textSecondary }}> ({l.code})</Text> : null}
                  {l.flag ? <Text style={{ color: c.danger }}> — {l.flag}</Text> : null}
                </Text>
                <Text style={{ color: c.text, fontSize: 14, fontWeight: '600' }}>{money(l.amount)}</Text>
              </View>
            ))}
            <Bullets title="Things to question" items={b.red_flags} color={c.danger} />
            <Bullets title="What to do next" items={b.next_steps} />
          </Card>
        ) : null}
        {b ? (
          <Card>
            <Text style={{ color: c.text, fontWeight: '800', fontSize: 16 }}>Write my letter</Text>
            <Muted>What do you want to ask for?</Muted>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {ASKS.map(([k, v]) => (
                <Chip key={k} label={v} selected={ask.includes(k)} onPress={() => setAsk(ask.includes(k) ? ask.filter((x) => x !== k) : [...ask, k])} />
              ))}
            </View>
            <Field value={notes} onChangeText={setNotes} placeholder="Anything else? e.g. I never got the X-ray they charged for" multiline />
            <Button title={letter.busy ? 'Writing…' : 'Write the letter'} onPress={write} />
          </Card>
        ) : null}
        {letter.busy && !text ? <AIAnswer text={letter.raw} busy /> : null}
        {text ? <LetterCard title="Billing dispute letter" text={text} note="✨ Drafted by AI. Read it before you send it. Keep a copy and send it by mail or the billing portal so there is a record." /> : null}
        <Links
          links={[
            ['No Surprises Act: surprise bills (CMS)', 'https://www.cms.gov/nosurprises'],
            ['Dollar For: free help with hospital bills', 'https://dollarfor.org'],
            ['Your rights with medical debt (CFPB)', 'https://www.consumerfinance.gov/consumer-tools/medical-debt/'],
          ]}
        />
      </AIGate>
      <NextSteps id="bill" />
    </Screen>
  );
}

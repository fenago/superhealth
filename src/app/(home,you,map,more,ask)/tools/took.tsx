import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import { AIAnswer, AIGate, PhotoButtons, PhotoPreview, type Photo } from '@/components/ai-ui';
import { EmptyState } from '@/components/empty-state';
import { NextSteps } from '@/components/feature-ui';
import { Button, Card, H, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { aiState, parseJSON, runAI, useAI, usingCloud } from '@/lib/ai';
import { dosesOn, logDose, myMeds, type Dose } from '@/lib/doses';
import { success } from '@/lib/haptics';
import { ANY_INPUT_LANGUAGE } from '@/lib/ai-language';
import { fmtTime } from '@/lib/format';
import { useT } from '@/i18n';
import { isSensitiveName } from '@/lib/sensitive';
import { hideSensitiveFor } from '@/lib/sensitive-cloud';

type Look = { color?: string; shape?: string; imprint?: string | null; match?: string | null; sure?: 'high' | 'medium' | 'low'; why?: string };

const time = (t: number) => fmtTime(t);

/** Snap the pill in your hand: the AI matches its look to your medicines and you log the dose. */
export default function TookScreen() {
  const c = useTheme();
  const t = useT();
  const ai = useAI();
  const [meds, setMeds] = useState<string[]>([]);
  const [today, setToday] = useState<Dose[]>([]);
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [raw, setRaw] = useState('');
  const [look, setLook] = useState<Look | null>(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    myMeds().then(setMeds);
    dosesOn().then(setToday);
  }, []);

  const read = async (p: Photo) => {
    setPhoto(p);
    setLook(null);
    setRaw('');
    setErr('');
    try {
      // A private medicine (HIV, opioid treatment…) is not named to a cloud AI (own key) unless allowed (sensitive-cloud.ts).
      const hide = hideSensitiveFor(usingCloud(aiState()));
      const listed = hide ? meds.filter((m) => !isSensitiveName(m)) : meds;
      const prompt = `This photo shows a pill, usually in someone's hand.
Their medicines: ${listed.length ? listed.join(', ') : 'none listed'}.
Describe the pill (color, shape, any letters or numbers printed on it). Then say which of THEIR medicines it most likely is, using what you know about how those medicines usually look. If you are not sure, say so: never guess with high confidence.
${ANY_INPUT_LANGUAGE}
Reply with ONLY a JSON object:
{"color":..., "shape":..., "imprint": the printed text or null, "match": one medicine from their list exactly as written, or null,
 "sure": "high"|"medium"|"low", "why": one short plain sentence}`;
      const out = await runAI([{ type: 'image', path: p.uri, base64: p.base64 }, { type: 'text', text: prompt }], setRaw, undefined, undefined, { photos: 'scene' });
      const j = parseJSON<Look>(out);
      if (j?.color || j?.shape) setLook(j);
      else setErr(t('toolsc.tookNoPill'));
    } catch (e: any) {
      setErr(e?.message ?? t('toolsc.tookError'));
    }
  };

  const log = async (med: string) => {
    setToday(await logDose(med, photo ? 'photo' : 'tap'));
    success();
    setLook(null);
    setPhoto(null);
  };

  return (
    <Screen noTopInset>
      <Card testID="took-today">
        <H level={3}>{t('toolsc.tookToday')}</H>
        {today.length ? (
          today.map((d) => (
            <Text key={d.t} style={{ color: c.text, fontSize: 15 }}>
              {t('toolsc.tookLogged', { med: d.med, time: time(d.t) })}
            </Text>
          ))
        ) : (
          <EmptyState sf="pills" emoji="💊" title={t('toolsc.tookEmptyTitle')} body={t('toolsc.tookEmptyBody')} />
        )}
      </Card>
      <AIGate>
        <Muted>{t('toolsc.tookIntro')}</Muted>
        {!meds.length ? <Muted>{t('toolsc.tookNoMeds')}</Muted> : null}
        <PhotoButtons onPhoto={read} label={t('toolsc.tookPhotoBtn')} />
        {photo ? <PhotoPreview uri={photo.uri} /> : null}
        {ai.busy && !look ? <AIAnswer text={raw ? t('toolsc.tookLooking') : ''} busy /> : null}
        {err ? <Muted style={{ color: c.danger }}>{err}</Muted> : null}
        {look ? (
          <Card testID="took-result">
            <Text style={{ color: c.text, fontSize: 15 }}>
              {[look.color, look.shape].filter(Boolean).join(', ')}
              {look.imprint ? t('toolsc.tookMarked', { imprint: look.imprint }) : ''}
            </Text>
            {look.match ? (
              <Text style={{ color: c.text, fontSize: 17, fontWeight: '700' }}>
                {t('toolsc.tookLooksLike', { med: look.match })}
                <Text style={{ color: c.textSecondary, fontSize: 13, fontWeight: '400' }}> · {look.sure === 'high' ? t('toolsc.tookSureHigh') : look.sure === 'medium' ? t('toolsc.tookSureMed') : t('toolsc.tookSureLow')}</Text>
              </Text>
            ) : (
              <Text style={{ color: c.text, fontSize: 16, fontWeight: '600' }}>{t('toolsc.tookNoMatch')}</Text>
            )}
            {look.why ? <Muted>{look.why}</Muted> : null}
            {look.match ? <Button title={t('toolsc.tookLog', { med: look.match })} onPress={() => log(look.match!)} testID="took-log" /> : null}
            {meds.filter((m) => m !== look.match).length ? (
              <View style={{ gap: 6 }}>
                <Muted>{t('toolsc.tookPickOther')}</Muted>
                {meds
                  .filter((m) => m !== look.match)
                  .map((m) => (
                    <Button key={m} title={m} variant="ghost" onPress={() => log(m)} />
                  ))}
              </View>
            ) : null}
            <Text style={{ color: c.textSecondary, fontSize: 12 }}>{t('toolsc.tookAiNote')}</Text>
          </Card>
        ) : null}
      </AIGate>
      {meds.length ? (
        <Card>
          <Muted>{t('toolsc.tookNoPhoto')}</Muted>
          {meds.map((m) => (
            <Button key={m} title={t('toolsc.tookITook', { med: m })} variant="ghost" onPress={() => log(m)} />
          ))}
        </Card>
      ) : null}
      <NextSteps id="took" />
    </Screen>
  );
}

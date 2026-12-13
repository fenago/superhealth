import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Text } from 'react-native';

import { NextSteps } from '@/components/feature-ui';
import { openLink } from '@/components/rich-text';
import { Bullets, Field, Label, LetterCard, Links } from '@/components/tool-ui';
import { Button, Card, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { FPL_YEAR, fplPercent, povertyLine } from '@/lib/fpl';
import { loadHousehold, type Household } from '@/lib/household';
import { useT, type MessageKey } from '@/i18n';

function tier(p: number): MessageKey {
  if (p <= 200) return 'toolsa.aidTier200';
  if (p <= 300) return 'toolsa.aidTier300';
  if (p <= 400) return 'toolsa.aidTier400';
  return 'toolsa.aidTierAbove';
}

/** Hospital financial assistance (charity care): estimate, steps and a request letter. */
export default function Aid() {
  const c = useTheme();
  const t = useT();
  const [h, setH] = useState<Household | null>(null);
  const [hospital, setHospital] = useState('');
  useEffect(() => {
    loadHousehold().then(setH);
  }, []);
  const inc = h ? parseFloat(h.income) : NaN;
  const p = h && !isNaN(inc) ? fplPercent(inc, h.size, h.state) : null;

  const letterVars = { hospital: hospital || t('toolsa.aidLetterHospitalPh'), size: h?.size ?? t('toolsa.aidLetterNumberPh'), income: h?.income || t('toolsa.aidLetterAmountPh'), p: p ?? '' };
  const letter = p ? t('toolsa.aidLetterWithPct', letterVars) : t('toolsa.aidLetter', letterVars);

  return (
    <Screen noTopInset>
      <Muted>{t('toolsa.aidIntro')}</Muted>
      {p != null ? (
        <Card style={{ borderColor: c.primary }}>
          <Text style={{ color: c.text, fontSize: 17, fontWeight: '800' }}>{t('toolsa.aidPovertyPct', { p })}</Text>
          <Text style={{ color: c.text, fontSize: 15, lineHeight: 21 }}>{t(tier(p))}</Text>
          <Muted>
            {t('toolsa.aidFplNote', { count: h!.size, amount: Math.round(povertyLine(h!.size, h!.state) * 2).toLocaleString(), year: FPL_YEAR })}
          </Muted>
        </Card>
      ) : (
        <Card>
          <Muted>{t('toolsa.aidAddHousehold')}</Muted>
          <Button title={t('toolsa.aidOpenScreener')} variant="ghost" onPress={() => router.push('/tools/coverage')} />
        </Card>
      )}
      <Card>
        <Label>{t('toolsa.aidWhichHospital')}</Label>
        <Field value={hospital} onChangeText={setHospital} placeholder={t('toolsa.aidHospitalPlaceholder')} />
        <Button
          title={t('toolsa.aidFindPolicy')}
          variant="ghost"
          onPress={() => openLink('https://www.google.com/search?q=' + encodeURIComponent(`${hospital || 'hospital'} financial assistance policy application`))}
        />
        <Bullets
          title={t('toolsa.aidHowToApply')}
          items={[
            t('toolsa.aidStep1'),
            t('toolsa.aidStep2'),
            t('toolsa.aidStep3'),
            t('toolsa.aidStep4'),
            t('toolsa.aidStep5'),
          ]}
        />
      </Card>
      <LetterCard title={t('toolsa.aidLetterTitle')} text={letter} note={t('toolsa.aidLetterNote')} />
      <Button title={t('toolsa.aidDecodeBill')} variant="ghost" onPress={() => router.push('/tools/bill')} />
      <Links
        links={[
          [t('toolsa.aidLinkDollarFor'), 'https://dollarfor.org'],
          [t('toolsa.aidLinkHealthCenter'), 'https://findahealthcenter.hrsa.gov'],
          [t('toolsa.aidLinkIrs'), 'https://www.irs.gov/charities-non-profits/financial-assistance-policy-and-emergency-medical-care-policy-section-501r4'],
        ]}
      />
      <NextSteps id="aid" />
    </Screen>
  );
}

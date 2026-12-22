import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { CostBars } from '@/components/charts';
import { NextSteps } from '@/components/feature-ui';
import { GlassButton } from '@/components/glass';
import { Card, H, Muted, Screen } from '@/components/ui';
import { CARBS, CHEAP, CULTURE, LABEL, PLATE, SNACKS, SWAPS, WAYS, type Way } from '@/data/sugar-foods';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { success } from '@/lib/haptics';
import { activeId } from '@/lib/people';
import { ketoCautions, loadSugarFoods, needsDoctorAsk, saveWay, whyLine, type SugarWhy } from '@/lib/sugar-foods';
import { todayLocal } from '@/lib/use-care';

type Status = { state: 'idle' } | { state: 'saving' } | { state: 'saved'; way: Way | null } | { state: 'failed'; why: string };

/**
 * Food for your blood sugar (lib/sugar-foods.ts, words in i18n/sugar.ts): why carbs matter, the plate, ways of eating
 * that help (the keto part names their own insulin, sulfonylurea or SGLT2 medicine first), cheap foods, swaps,
 * snacks, the label and foods from home. "I'm trying this" saves the way they eat to the graph (eat:way fact).
 * Reached from an A1c or sugar result, a diabetes condition or medicine (next-steps/links.ts), the chat and Tools.
 */
export default function SugarFoods() {
  const c = useTheme();
  const t = useT();
  const [why, setWhy] = useState<SugarWhy | null>(null);
  const [meds, setMeds] = useState<string[]>([]);
  const [way, setWay] = useState<Way | null>(null);
  const [status, setStatus] = useState<Status>({ state: 'idle' });
  /** Keto or lower-carb waiting on "Have you talked with your doctor?"; `later` after "Not yet". */
  const [asking, setAsking] = useState<{ way: Way; later?: boolean } | null>(null);

  useEffect(() => {
    let on = true;
    loadSugarFoods(activeId(), todayLocal())
      .then((r) => {
        if (!on) return;
        setWhy(r.why);
        setMeds(r.meds);
        setWay(r.way);
      })
      .catch(() => {});
    return () => {
      on = false;
    };
  }, []);

  const pick = useCallback(
    async (next: Way | null) => {
      setAsking(null);
      setStatus({ state: 'saving' });
      try {
        await saveWay(activeId(), next);
        setWay(next);
        setStatus({ state: 'saved', way: next });
        success();
      } catch (e: any) {
        setStatus({ state: 'failed', why: e?.code === 'norecord' ? t('sugar.noRecord') : (e?.message ?? String(e)) });
      }
    },
    [t],
  );

  const line = (k: string) => t(`sugar.${k}` as MessageKey);
  const bullets = (keys: readonly string[], id: string) => (
    <View style={{ gap: 6 }} testID={id}>
      {keys.map((k) => (
        <Text key={k} style={{ color: c.text, fontSize: 15.5, lineHeight: 22 }}>
          • {line(k)}
        </Text>
      ))}
    </View>
  );
  const cautions = ketoCautions(meds);
  const busy = status.state === 'saving';

  return (
    <Screen noTopInset>
      <Muted>{t('sugar.intro')}</Muted>
      {why ? (
        <Card tint="accent" testID="sugar-for-you">
          <Text style={{ color: c.text, fontSize: 16, fontWeight: '700' }}>{whyLine(why, t)}</Text>
        </Card>
      ) : (
        <Muted testID="sugar-not-on-list">{t('sugar.notOnList')}</Muted>
      )}

      <Card testID="sugar-carbs">
        <H level={3}>{t('sugar.carbsTitle')}</H>
        {bullets(CARBS, 'sugar-carbs-list')}
      </Card>

      <Card testID="sugar-plate">
        <H level={3}>{t('sugar.plateTitle')}</H>
        <Text style={{ color: c.text, fontSize: 15.5, lineHeight: 22 }}>{t('sugar.plateHow')}</Text>
        <CostBars title={t('sugar.plateChart')} unit="%" bars={PLATE.map((p) => ({ label: line(p.key), value: p.pct }))} note={t('sugar.plateSource')} testID="sugar-plate-chart" />
      </Card>

      <H>{t('sugar.waysTitle')}</H>
      {WAYS.map((w) => {
        const mine = way === w;
        return (
          <Card key={w} testID={`sugar-way-${w}`} tint={mine ? 'primary' : undefined}>
            <H level={3}>{line(`way_${w}`)}</H>
            {w === 'keto' || w === 'lowcarb'
              ? cautions.map((k) => (
                  <View key={k.med} accessibilityRole="alert" style={{ borderStartWidth: 4, borderStartColor: c.danger, paddingStart: 10 }} testID="sugar-keto-mine">
                    <Text style={{ color: c.text, fontSize: 15.5, lineHeight: 22, fontWeight: '700' }}>⚠️ {t(k.kind === 'sglt2' ? 'sugar.ketoSglt2' : 'sugar.ketoLow', { med: k.med })}</Text>
                  </View>
                ))
              : null}
            <Text style={{ color: c.text, fontSize: 15.5, lineHeight: 22 }}>{line(`way_${w}Why`)}</Text>
            {w === 'keto' ? (
              <>
                <View style={{ borderStartWidth: 4, borderStartColor: c.danger, paddingStart: 10 }} testID="sugar-keto-ask">
                  <Text style={{ color: c.text, fontSize: 15.5, lineHeight: 22 }}>{t('sugar.ketoAsk')}</Text>
                </View>
                <Text style={{ color: c.text, fontSize: 15, lineHeight: 21, fontWeight: '600' }}>{t('sugar.noChange')}</Text>
              </>
            ) : null}
            {mine ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
                <Text style={{ color: c.text, fontWeight: '700', fontSize: 15 }}>✓ {t('sugar.trying')}</Text>
                <GlassButton title={t('sugar.stopBtn')} variant="glass" disabled={busy} onPress={() => pick(null)} testID={`sugar-stop-${w}`} />
              </View>
            ) : asking?.way === w && !asking.later ? (
              <View accessibilityLiveRegion="polite" style={{ gap: 8 }} testID={`sugar-ask-${w}`}>
                <Text style={{ color: c.text, fontSize: 15.5, lineHeight: 22, fontWeight: '700' }}>{t('sugar.askDoctor')}</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                  <GlassButton title={t('sugar.askYes')} variant="glass" disabled={busy} onPress={() => pick(w)} testID={`sugar-ask-yes-${w}`} />
                  <GlassButton title={t('sugar.askNo')} variant="glass" onPress={() => setAsking({ way: w, later: true })} testID={`sugar-ask-no-${w}`} />
                </View>
              </View>
            ) : (
              <>
                {asking?.way === w && asking.later ? <Text style={{ color: c.text, fontSize: 15, lineHeight: 21 }}>{t('sugar.askLater')}</Text> : null}
                <GlassButton
                  title={t('sugar.tryBtn')}
                  variant="glass"
                  icon="checkmark.circle"
                  disabled={busy}
                  onPress={() => (needsDoctorAsk(w, meds) ? (setStatus({ state: 'idle' }), setAsking({ way: w })) : pick(w))}
                  testID={`sugar-try-${w}`}
                />
              </>
            )}
          </Card>
        );
      })}
      {status.state !== 'idle' ? (
        <View accessibilityLiveRegion="polite" style={{ gap: 4 }} testID="sugar-status">
          <Text style={{ color: status.state === 'failed' ? c.danger : c.text, fontSize: 15, fontWeight: '600' }}>
            {status.state === 'saving'
              ? t('sugar.saving')
              : status.state === 'failed'
                ? t('sugar.saveFail', { why: status.why })
                : status.way
                  ? t('sugar.saved', { way: line(`way_${status.way}`) })
                  : t('sugar.removed')}
          </Text>
          {status.state === 'saved' ? (
            <Pressable accessibilityRole="link" hitSlop={8} onPress={() => router.push('/you/loose' as never)} style={{ minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' }}>
              <Text style={{ color: c.link, fontSize: 15, fontWeight: '600' }}>{t('sugar.seeIt')}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      <Card testID="sugar-cheap">
        <H level={3}>{t('sugar.cheapTitle')}</H>
        {bullets(CHEAP, 'sugar-cheap-list')}
      </Card>

      <Card testID="sugar-swaps">
        <H level={3}>{t('sugar.swapsTitle')}</H>
        {bullets(SWAPS.map((s) => s.key), 'sugar-swaps-list')}
      </Card>

      <Card testID="sugar-snacks">
        <H level={3}>{t('sugar.snacksTitle')}</H>
        {bullets(SNACKS.map((s) => s.key), 'sugar-snacks-list')}
        <H level={3}>{t('sugar.packTitle')}</H>
        <Text style={{ color: c.text, fontSize: 15.5, lineHeight: 22 }}>{t('sugar.packText')}</Text>
        <H level={3}>{t('sugar.labelTitle')}</H>
        {bullets(LABEL, 'sugar-label-list')}
      </Card>

      <Card testID="sugar-culture">
        <H level={3}>{t('sugar.cultureTitle')}</H>
        {bullets(CULTURE, 'sugar-culture-list')}
      </Card>

      <Card testID="sugar-help">
        <H level={3}>{t('sugar.helpTitle')}</H>
        {bullets(['help1', 'help4', 'help2', 'help3'], 'sugar-help-list')}
        <GlassButton title={t('sugar.findClinic')} variant="glass" icon="mappin.and.ellipse" onPress={() => router.push('/tools/nearby' as never)} testID="sugar-find-clinic" />
      </Card>

      <NextSteps id="sugarfoods" />
    </Screen>
  );
}

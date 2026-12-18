import { useState } from 'react';
import { Text, View } from 'react-native';

import { AIAnswer, AIGate, PhotoButtons, PhotoPreview, type Photo } from '@/components/ai-ui';
import { NextSteps } from '@/components/feature-ui';
import { Card, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { parseJSON, runAI, useAI } from '@/lib/ai';
import { memoryContext } from '@/lib/memory';
import { success } from '@/lib/haptics';
import { ANY_INPUT_LANGUAGE } from '@/lib/ai-language';

type Dish = { name: string; why: string; ask?: string };
type Menu = { best?: Dish[]; okay?: Dish[]; avoid?: Dish[]; ask?: string[]; tip?: string };

const SECTIONS = [
  ['best', 'toolsb.menuBest'],
  ['okay', 'toolsb.menuOkay'],
  ['avoid', 'toolsb.menuAvoid'],
] as const satisfies readonly (readonly [string, MessageKey])[];

/** Restaurant menu photo → the dishes that fit the person's own conditions, and what to ask the server. */
export default function MenuScreen() {
  const c = useTheme();
  const t = useT();
  const ai = useAI();
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [raw, setRaw] = useState('');
  const [menu, setMenu] = useState<Menu | null>(null);
  const [err, setErr] = useState('');

  const read = async (p: Photo) => {
    setPhoto(p);
    setMenu(null);
    setRaw('');
    setErr('');
    try {
      const ctx = await memoryContext();
      const prompt = `This is a photo of a restaurant menu. About the person:\n${ctx || 'No health details given.'}
Read the dishes on the menu. Pick the ones that best fit THIS person's conditions (for example low salt for high blood pressure or heart failure, fewer refined carbs and sugar for diabetes, less saturated fat for cholesterol, lower potassium and phosphorus for kidney disease, and any allergies).
${ANY_INPUT_LANGUAGE}
Reply with ONLY a JSON object:
{"best":[{"name": dish as printed, "why": one short plain sentence}] (2 to 4 dishes),
 "okay":[{"name":..., "why":..., "ask": a simple change to ask for, like "sauce on the side"}] (up to 3),
 "avoid":[{"name":..., "why":...}] (up to 3),
 "ask": [up to 3 short questions to ask the server],
 "tip": one practical tip for eating out}
Only use dishes you can actually read on the menu. Be kind, never shaming.`;
      const out = await runAI([{ type: 'image', path: p.uri, base64: p.base64 }, { type: 'text', text: prompt }], setRaw);
      const j = parseJSON<Menu>(out);
      if (j?.best?.length || j?.okay?.length) {
        setMenu(j);
        success();
      } else setErr(t('toolsb.menuCantRead'));
    } catch (e: any) {
      setErr(e?.message ?? t('toolsb.lblWrong'));
    }
  };

  return (
    <Screen noTopInset>
      <AIGate>
        <Muted>{t('toolsb.menuIntro')}</Muted>
        <PhotoButtons onPhoto={read} label={t('toolsb.menuPhoto')} />
        {photo ? <PhotoPreview uri={photo.uri} /> : null}
        {ai.busy && !menu ? <AIAnswer text={raw ? t('toolsb.menuReading') : ''} busy /> : null}
        {err ? <Muted style={{ color: c.danger }}>{err}</Muted> : null}
        {menu ? (
          <Card testID="menu-result">
            {SECTIONS.map(([k, label]) =>
              menu[k]?.length ? (
                <View key={k} style={{ gap: 6 }}>
                  <Text style={{ color: c.text, fontWeight: '700', fontSize: 16 }}>{t(label)}</Text>
                  {menu[k]!.map((d) => (
                    <View key={d.name} style={{ gap: 2 }}>
                      <Text style={{ color: c.text, fontWeight: '600', fontSize: 15.5 }}>{d.name}</Text>
                      <Text style={{ color: c.textSecondary, fontSize: 14 }}>{d.why}</Text>
                      {d.ask ? <Text style={{ color: c.text, fontSize: 14 }}>{t('toolsb.menuAskFor', { x: d.ask })}</Text> : null}
                    </View>
                  ))}
                </View>
              ) : null,
            )}
            {menu.ask?.length ? (
              <View style={{ gap: 2 }}>
                <Text style={{ color: c.text, fontWeight: '700' }}>{t('toolsb.menuAskServer')}</Text>
                {menu.ask.map((q) => (
                  <Text key={q} style={{ color: c.text, fontSize: 14.5 }}>
                    • {q}
                  </Text>
                ))}
              </View>
            ) : null}
            {menu.tip ? <Muted>{t('toolsb.menuTip', { x: menu.tip })}</Muted> : null}
            <Text style={{ color: c.textSecondary, fontSize: 12 }}>{t('toolsb.menuFooter')}</Text>
          </Card>
        ) : null}
      </AIGate>
      <NextSteps id="menu" />
    </Screen>
  );
}

import { router } from 'expo-router';
import { useState } from 'react';
import { AccessibilityInfo, Text, TextInput, View } from 'react-native';

import { PressableScale } from '@/components/glass';
import { Frost, OnScene, sceneShadow } from '@/components/scene';
import { useT, type MessageKey } from '@/i18n';
import { PROBLEMS, URGENT_MID } from '@/lib/care-costs';
import { checkInDue, closeTriage, useLastTriage, type TriageOutcome } from '@/lib/care-loop';
import { addWin, money } from '@/lib/wins';

type Phase = 'ask' | 'cost' | 'reply' | 'sick' | 'hidden';

function Pill({ label, onPress, testID, strong }: { label: string; onPress: () => void; testID?: string; strong?: boolean }) {
  return (
    <PressableScale testID={testID} accessibilityRole="button" haptic="selection" onPress={onPress} style={{ flexGrow: 1 }}>
      <View
        style={{
          minHeight: 48,
          paddingHorizontal: 16,
          paddingVertical: 10,
          borderRadius: 999,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: strong ? '#FFFFFF' : 'rgba(255,255,255,0.16)',
          borderWidth: 1,
          borderColor: 'rgba(255,255,255,0.5)',
        }}>
        <Text style={{ color: strong ? '#1B2033' : OnScene.text, fontSize: 16, fontWeight: '700', textAlign: 'center' }}>{label}</Text>
      </View>
    </PressableScale>
  );
}

/**
 * "How did it go?" (imagineer.md D2, the loop closes). One to three days after "Where to go",
 * Home asks once. If they went to a visit and paid less than urgent care, it counts as a win.
 */
export function CareCheckIn() {
  const t = useT();
  const last = useLastTriage();
  const [phase, setPhase] = useState<Phase>('ask');
  const [reply, setReply] = useState('');
  const [paid, setPaid] = useState('');

  if (phase === 'hidden' || !last) return null;
  if (phase === 'ask' && !checkInDue(last)) return null;

  const problem = PROBLEMS.find((p) => p.id === last.problem);
  // What they answered is saved with the "where to go" record ("I went" becomes the visit, with its cost).
  const say = (key: MessageKey, answer: TriageOutcome, vars?: Record<string, string>) => {
    const text = t(key, vars);
    setReply(text);
    AccessibilityInfo.announceForAccessibility(text);
    setPhase('reply');
    closeTriage(answer);
  };

  const saveCost = () => {
    const n = parseFloat(paid.replace(/[^0-9.]/g, ''));
    if (!Number.isFinite(n) || n < 0) return say('home.loopThanks', { outcome: 'went' });
    const saved = Math.round(URGENT_MID - n);
    if (saved > 0) {
      addWin(t('home.loopWin', { amount: money(n) }), { saved, emoji: '🩺' });
      return say('home.loopSaved', { outcome: 'went', paid: n }, { amount: money(saved) });
    }
    say('home.loopThanks', { outcome: 'went', paid: n });
  };

  return (
    <Frost dark radius={22} style={{ padding: 16, gap: 12 }}>
      <View testID="care-check-in" style={{ gap: 4 }}>
        <Text accessibilityRole="header" style={{ color: OnScene.text, fontSize: 20, fontWeight: '700', ...sceneShadow }}>
          {phase === 'cost' ? t('home.loopCost') : t('home.loopTitle')}
        </Text>
        {phase === 'ask' && problem ? <Text style={{ color: OnScene.soft, fontSize: 15, ...sceneShadow }}>{t('home.loopAsked', { problem: t(problem.label) })}</Text> : null}
      </View>

      {phase === 'ask' ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Pill testID="loop-better" label={t('home.loopBetter')} onPress={() => say('home.loopBetterReply', { outcome: 'better' })} />
          <Pill testID="loop-went" label={t('home.loopWent')} onPress={() => setPhase('cost')} />
          <Pill
            testID="loop-sick"
            label={t('home.loopSick')}
            onPress={() => {
              setPhase('sick');
              closeTriage({ outcome: 'sick' });
            }}
          />
        </View>
      ) : null}

      {phase === 'cost' ? (
        <>
          <TextInput
            testID="loop-cost"
            accessibilityLabel={t('home.loopCostLabel')}
            placeholder="$"
            placeholderTextColor={OnScene.faint}
            keyboardType="decimal-pad"
            value={paid}
            onChangeText={setPaid}
            onSubmitEditing={saveCost}
            style={{ minHeight: 52, borderRadius: 14, paddingHorizontal: 16, fontSize: 22, fontWeight: '700', color: OnScene.text, backgroundColor: 'rgba(255,255,255,0.14)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.5)' }}
          />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Pill testID="loop-save" strong label={t('home.loopSave')} onPress={saveCost} />
            <Pill label={t('home.loopSkip')} onPress={() => say('home.loopThanks', { outcome: 'went' })} />
          </View>
        </>
      ) : null}

      {phase === 'reply' ? (
        <>
          <Text accessibilityLiveRegion="polite" style={{ color: OnScene.text, fontSize: 17, lineHeight: 23, ...sceneShadow }}>
            {reply}
          </Text>
          <Pill label={t('home.loopClose')} onPress={() => setPhase('hidden')} />
        </>
      ) : null}

      {phase === 'sick' ? (
        <>
          <Text style={{ color: OnScene.text, fontSize: 17, lineHeight: 23, ...sceneShadow }}>{t('home.loopSickReply')}</Text>
          <Text style={{ color: OnScene.text, fontSize: 16, fontWeight: '700', ...sceneShadow }}>{t('home.loopWorse')}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Pill testID="loop-where" strong label={t('home.loopWhereNow')} onPress={() => router.push('/tools/triage')} />
            <Pill label={t('home.loopClose')} onPress={() => setPhase('hidden')} />
          </View>
        </>
      ) : null}
    </Frost>
  );
}

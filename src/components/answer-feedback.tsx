import { useState } from 'react';
import { AccessibilityInfo, Pressable, Text, TextInput, View } from 'react-native';

import { Icon } from '@/components/calm';
import { LearnedChip } from '@/components/care-ui';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { rateChatAnswer, useVerdict, type RatedAnswer, type Verdict } from '@/lib/answer-feedback';
import { press } from '@/lib/haptics';

/**
 * Under an AI answer: "Helpful" and "Not right" (answer-feedback.ts). Tapping the chosen one again takes it back.
 * "Not right" asks, optionally, what was wrong in one line; a fact said there goes to the "I noticed" inbox.
 * Everything stays on this phone and teaches the search and the prompt for this person.
 */
export function AnswerFeedback({ a, useProfile }: { a: RatedAnswer; useProfile: boolean }) {
  const c = useTheme();
  const t = useT();
  const verdict = useVerdict(a.person, a.answerAt);
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState('');
  const [said, setSaid] = useState<'' | 'thanks' | 'wrong'>('');
  const [noticed, setNoticed] = useState(0);
  const wrong = verdict === 'wrong' || verdict === 'correction';

  const pick = (v: Verdict) => {
    press();
    const off = verdict === v || (v === 'wrong' && wrong);
    void rateChatAnswer(a, off ? null : v, { useProfile });
    setAsking(!off && v === 'wrong');
    setSaid(off ? '' : v === 'helpful' ? 'thanks' : '');
    setNote('');
    AccessibilityInfo.announceForAccessibility(off ? t('learn.fbTakenBack') : v === 'helpful' ? t('learn.fbThanks') : t('learn.fbWhat'));
  };
  const save = async (withNote: boolean) => {
    press();
    setAsking(false);
    setSaid('wrong');
    AccessibilityInfo.announceForAccessibility(t('learn.fbThanksWrong'));
    if (withNote && note.trim()) {
      const r = await rateChatAnswer(a, 'wrong', { note, useProfile });
      if (r.noticed) setNoticed(r.noticed);
    }
  };

  const btn = (v: Verdict, sf: string, label: string, a11y: string, on: boolean) => (
    <Pressable
      testID={`answer-${v}`}
      accessibilityRole="button"
      accessibilityLabel={a11y}
      accessibilityState={{ selected: on }}
      onPress={() => pick(v)}
      style={({ pressed }) => ({
        minHeight: 44,
        minWidth: 44,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 12,
        borderRadius: Radius.pill,
        borderWidth: on ? 1 : 0.5,
        borderColor: on ? c.primary : c.glassStroke,
        backgroundColor: on ? c.glassFill : 'transparent',
        opacity: pressed ? 0.7 : 1,
      })}>
      <Icon sf={on ? `${sf}.fill` : sf} size={15} color={on ? c.primary : c.textSecondary} />
      <Text maxFontSizeMultiplier={1.8} style={[Type.footnote, { color: on ? c.primary : c.textSecondary, fontWeight: on ? '700' : '500' }]}>
        {label}
      </Text>
    </Pressable>
  );

  return (
    <View testID="answer-feedback" style={{ gap: 8 }}>
      <View accessibilityRole="toolbar" accessibilityLabel={t('learn.fbGroup')} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {btn('helpful', 'hand.thumbsup', t('learn.fbHelpful'), t('learn.fbHelpfulA11y'), verdict === 'helpful')}
        {btn('wrong', 'hand.thumbsdown', t('learn.fbWrong'), t('learn.fbWrongA11y'), wrong)}
      </View>
      {asking ? (
        <View testID="answer-wrong-note" style={{ gap: 8, padding: 12, borderRadius: Radius.card, backgroundColor: c.glassFill, borderWidth: 0.5, borderColor: c.glassStroke }}>
          <Text style={[Type.subheadline, { color: c.text, fontWeight: '600' }]}>{t('learn.fbWhat')}</Text>
          <TextInput
            testID="answer-wrong-input"
            value={note}
            onChangeText={setNote}
            placeholder={t('learn.fbWhatHint')}
            placeholderTextColor={c.textSecondary}
            accessibilityLabel={t('learn.fbWhat')}
            accessibilityHint={t('learn.fbWhatHint')}
            maxLength={300}
            returnKeyType="done"
            onSubmitEditing={() => void save(true)}
            style={{ minHeight: 44, borderWidth: 0.5, borderColor: c.glassStroke, borderRadius: 12, paddingHorizontal: 12, color: c.text, backgroundColor: c.background, fontSize: 16 }}
          />
          <View style={{ flexDirection: 'row', gap: 16, alignItems: 'center' }}>
            <Pressable testID="answer-wrong-save" accessibilityRole="button" onPress={() => void save(true)} style={{ minHeight: 44, justifyContent: 'center' }}>
              <Text style={[Type.subheadline, { color: c.link, fontWeight: '700' }]}>{t('learn.fbSave')}</Text>
            </Pressable>
            <Pressable testID="answer-wrong-skip" accessibilityRole="button" onPress={() => void save(false)} style={{ minHeight: 44, justifyContent: 'center' }}>
              <Text style={[Type.subheadline, { color: c.textSecondary, fontWeight: '600' }]}>{t('learn.fbSkip')}</Text>
            </Pressable>
          </View>
        </View>
      ) : null}
      {said ? (
        <Text testID="answer-feedback-thanks" accessibilityLiveRegion="polite" style={[Type.footnote, { color: c.textSecondary }]}>
          {said === 'thanks' ? t('learn.fbThanks') : t('learn.fbThanksWrong')}
        </Text>
      ) : null}
      {noticed ? <LearnedChip count={noticed} personId={a.person} /> : null}
    </View>
  );
}

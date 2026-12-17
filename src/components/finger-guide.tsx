import { Text, View } from 'react-native';
import { Icon } from '@/components/calm';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import type { PulseLens } from '@/lib/pulse';

const RED = '#D92D20';

/**
 * Where the finger goes: on a lens (yes), not on the light (no). A plain drawing, not a map of one phone: which lens is
 * the main camera differs between phones, so people try each one until the circle turns red.
 */
export function FingerGuide() {
  const c = useTheme();
  const t = useT();
  const ring = { width: 46, height: 46, borderRadius: 23, borderWidth: 4, borderColor: '#5B6270', backgroundColor: '#15181F', alignItems: 'center', justifyContent: 'center' } as const;
  const item = { flex: 1, alignItems: 'center', gap: 8 } as const;
  return (
    <View testID="finger-guide" accessible accessibilityLabel={`${t('vitals.guideLens')}. ${t('vitals.guideLight')}.`} style={{ gap: 8, padding: 14, borderRadius: 14, borderWidth: 1, borderColor: c.line }}>
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <View style={item}>
          <View style={{ height: 66, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <View style={ring} />
            {/* A fingertip resting over one lens. */}
            <View style={{ width: 62, height: 62, borderRadius: 31, backgroundColor: RED, alignItems: 'center', justifyContent: 'center' }}>
              <Icon sf="checkmark" size={28} color="#FFFFFF" />
            </View>
          </View>
          <Text style={[Type.subheadline, { color: c.text, fontWeight: '700', textAlign: 'center' }]}>{t('vitals.guideLens')}</Text>
        </View>
        <View style={item}>
          <View style={{ height: 66, alignItems: 'center', justifyContent: 'center' }}>
            <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: '#FFE08A', borderWidth: 2, borderColor: '#B98900', alignItems: 'center', justifyContent: 'center' }}>
              <Icon sf="xmark" size={18} color="#5C4400" />
            </View>
          </View>
          <Text style={[Type.subheadline, { color: c.text, fontWeight: '700', textAlign: 'center' }]}>{t('vitals.guideLight')}</Text>
        </View>
      </View>
      <Text style={[Type.footnote, { color: c.textSecondary, textAlign: 'center' }]}>{t('vitals.guideNote')}</Text>
    </View>
  );
}

/** What the camera sees right now, in words and color. Solid red with a check mark once the right lens is covered. */
export function FingerStatus({ lens, sure, rgb, text }: { lens: PulseLens; sure: boolean; rgb: [number, number, number] | null; text: string }) {
  const c = useTheme();
  const seen = rgb ? `rgb(${rgb.map((v) => Math.round(Math.max(0, Math.min(255, v)))).join(',')})` : 'transparent';
  return (
    <View
      testID="pulse-status"
      style={{ flexDirection: 'row', alignItems: 'center', gap: 14, padding: 14, borderRadius: 16, borderWidth: sure ? 0 : 1, borderColor: c.line, backgroundColor: sure ? RED : 'transparent' }}>
      <View
        accessible={false}
        style={{ width: 64, height: 64, borderRadius: 32, borderWidth: 2, borderColor: sure ? '#FFFFFF' : c.line, backgroundColor: sure ? RED : seen, alignItems: 'center', justifyContent: 'center' }}>
        {sure ? <Icon sf="checkmark" size={32} color="#FFFFFF" /> : lens === 'none' ? <Icon sf="camera.fill" size={24} color={c.textSecondary} /> : null}
      </View>
      <Text accessibilityLiveRegion="polite" style={[Type.headline, { color: sure ? '#FFFFFF' : c.text, flex: 1 }]}>{text}</Text>
    </View>
  );
}

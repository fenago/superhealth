import { Text } from 'react-native';

import { LanguageList, NoVoiceNote, TranslationStatusCard } from '@/components/language-picker';
import { Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';

/** Settings > Language: pick any language; shows on-phone translation progress for the one in use. */
export default function LanguageScreen() {
  const c = useTheme();
  const t = useT();
  return (
    <Screen noTopInset>
      <Text style={[Type.body, { color: c.textSecondary }]}>{t('language.pickerSub')}</Text>
      <TranslationStatusCard />
      <NoVoiceNote />
      <LanguageList />
    </Screen>
  );
}

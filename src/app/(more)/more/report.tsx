import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Share, TextInput } from 'react-native';

import { Button, Muted, Screen } from '@/components/ui';
import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';

export default function Report() {
  const c = useTheme();
  const t = useT();
  const params = useLocalSearchParams<{ where?: string; what?: string }>();
  const [where, setWhere] = useState(params.where ?? '');
  const [what, setWhat] = useState(params.what ? t('screens.reportPrefill', { what: params.what }) : '');
  const input = { backgroundColor: c.surface, borderColor: c.line, borderWidth: 1, borderRadius: Radius.sm, padding: 12, fontSize: 15.5, color: c.text } as const;
  const text = `Health Super List mistake report\nWhere: ${where}\nWhat: ${what}\nPage date: November 12, 2026`;
  return (
    <Screen noTopInset>
      <Muted style={{ fontSize: 15 }}>
        {t('screens.reportIntro')}
      </Muted>
      <Muted>{t('screens.reportWhere')}</Muted>
      <TextInput value={where} onChangeText={setWhere} placeholder={t('screens.reportWherePh')} placeholderTextColor={c.textSecondary} style={input} />
      <Muted>{t('screens.reportWhat')}</Muted>
      <TextInput value={what} onChangeText={setWhat} multiline style={[input, { minHeight: 120, textAlignVertical: 'top' }]} />
      <Button title={t('screens.reportSend')} onPress={() => Share.share({ message: text })} />
      <Muted style={{ fontSize: 13 }}>{t('screens.reportShareNote')}</Muted>
    </Screen>
  );
}

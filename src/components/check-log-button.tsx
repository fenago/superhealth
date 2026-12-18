import { useState } from 'react';
import { Text, View } from 'react-native';

import { GlassButton } from '@/components/glass';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { shareCheckLog } from '@/lib/check-log';

/** "Send the check log": opens the share sheet with one check's readings, so a check that fails can be worked out. */
export function CheckLogButton({ uri, data }: { uri: string | null; data?: boolean }) {
  const c = useTheme();
  const t = useT();
  const [failed, setFailed] = useState(false);
  if (!uri) return null;
  return (
    <View style={{ gap: 6 }}>
      <GlassButton
        testID="check-log-send"
        title={t('numbers.logSend')}
        icon="square.and.arrow.up"
        variant="glass"
        onPress={() => {
          setFailed(false);
          shareCheckLog(uri, t('numbers.logSend')).then((ok) => setFailed(!ok), () => setFailed(true));
        }}
      />
      <Text style={[Type.footnote, { color: failed ? c.danger : c.textSecondary }]}>{t(failed ? 'numbers.logFail' : data ? 'numbers.logNoteData' : 'numbers.logNote')}</Text>
    </View>
  );
}

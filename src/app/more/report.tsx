import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Share, TextInput } from 'react-native';

import { Button, Muted, Screen } from '@/components/ui';
import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

export default function Report() {
  const c = useTheme();
  const params = useLocalSearchParams<{ where?: string; what?: string }>();
  const [where, setWhere] = useState(params.where ?? '');
  const [what, setWhat] = useState(params.what ? `This answer seemed wrong or unsafe:\n\n${params.what}\n\nWhy: ` : '');
  const input = { backgroundColor: c.surface, borderColor: c.line, borderWidth: 1, borderRadius: Radius.sm, padding: 12, fontSize: 15.5, color: c.text } as const;
  const text = `Health Super List mistake report\nWhere: ${where}\nWhat: ${what}\nPage date: November 12, 2026`;
  return (
    <Screen noTopInset>
      <Muted style={{ fontSize: 15 }}>
        Found a wrong price, a broken link or something that doesn’t sound right? Tell us so we can fix it for everyone.
      </Muted>
      <Muted>Where in the app</Muted>
      <TextInput value={where} onChangeText={setWhere} placeholder="For example: Where to go, urgent care price" placeholderTextColor={c.textSecondary} style={input} />
      <Muted>What’s wrong, and what’s right if you know</Muted>
      <TextInput value={what} onChangeText={setWhat} multiline style={[input, { minHeight: 120, textAlignVertical: 'top' }]} />
      <Button title="Send report" onPress={() => Share.share({ message: text })} />
      <Muted style={{ fontSize: 13 }}>This opens your phone’s share sheet so you can send it by text or email.</Muted>
    </Screen>
  );
}

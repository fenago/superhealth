import { Redirect } from 'expo-router';
import { useState } from 'react';
import { Share, Text, TextInput, View } from 'react-native';

import { GlassButton, GlassCard } from '@/components/glass';
import { openLink } from '@/components/rich-text';
import { Muted, Screen } from '@/components/ui';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { ADMIN_EDIT_URL, clearAdminTest, refreshAdmin, SAFETY, testAdminPersona, usePersona } from '@/lib/persona';

/**
 * Admin: the app-wide default persona. Development builds only (tap the version line in More 5 times).
 * Release builds redirect away, so normal users can never reach it, even by deep link (App Review 2.3.1).
 * The live default comes from config/persona.json on GitHub, so editing that file updates every phone.
 * If that download fails or looks wrong, the copy built into the app is used, and the SAFETY rules are
 * always added locally (src/lib/persona.ts), so a remote edit can never remove them.
 */
export default function Admin() {
  return __DEV__ ? <AdminScreen /> : <Redirect href={'/more' as never} />;
}

function AdminScreen() {
  const c = useTheme();
  const s = usePersona();
  const [name, setName] = useState(s.adminName);
  const [text, setText] = useState(s.adminPersona);
  const [msg, setMsg] = useState('');
  const json = JSON.stringify({ name: name.trim(), persona: text.trim() }, null, 2);
  const field = { borderWidth: 0.5, borderColor: c.glassStroke, backgroundColor: c.glassFill, borderRadius: Radius.control, padding: 12, fontSize: 16, color: c.text } as const;

  return (
    <Screen noTopInset>
      <Text accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
        Admin: default AI persona
      </Text>
      <Muted>
        This is the personality everyone gets unless they pick their own. Now in use: “{s.adminName}” (from {s.adminSource}).
      </Muted>

      <GlassCard gap={8}>
        <Text style={[Type.headline, { color: c.text }]}>Name</Text>
        <TextInput testID="admin-name" value={name} onChangeText={setName} style={field} />
        <Text style={[Type.headline, { color: c.text }]}>Persona</Text>
        <TextInput testID="admin-persona" value={text} onChangeText={setText} multiline style={[field, { minHeight: 160, textAlignVertical: 'top' }]} />
        <Muted style={{ fontSize: 12.5 }}>The safety rules are added after this automatically.</Muted>
      </GlassCard>

      <GlassButton
        testID="admin-test"
        title="Test on this phone"
        onPress={async () => {
          await testAdminPersona(name.trim(), text.trim());
          setMsg('Now using this persona on this phone. Open Chat to try it.');
        }}
      />
      <GlassButton
        title="Publish for everyone"
        variant="glass"
        icon="square.and.arrow.up"
        onPress={async () => {
          await Share.share({ message: json });
          setMsg('Paste this into config/persona.json on GitHub (or send it to Mia). Every phone picks it up on its next launch.');
        }}
      />
      <GlassButton title="Edit the default on GitHub" variant="glass" onPress={() => openLink(ADMIN_EDIT_URL)} />
      <GlassButton
        title="Stop testing, use the published default"
        variant="glass"
        onPress={async () => {
          await clearAdminTest();
          const ok = await refreshAdmin();
          setMsg(ok ? 'Using the published default.' : 'Using the default built into the app (the online copy could not be reached).');
        }}
      />
      {msg ? <Muted style={{ color: c.text }}>{msg}</Muted> : null}

      <View style={{ gap: 6 }}>
        <Text style={[Type.footnote, { color: c.textSecondary, fontWeight: '700' }]}>SAFETY RULES (ALWAYS ADDED)</Text>
        <Text style={[Type.footnote, { color: c.textSecondary }]}>{SAFETY}</Text>
      </View>
    </Screen>
  );
}

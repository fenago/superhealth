import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, Switch, Text, View } from 'react-native';

import { ChoiceChip } from '@/components/care-ui';
import { DoctorLookup } from '@/components/doctor-lookup';
import { GlassButton, GlassCard } from '@/components/glass';
import { Disclosure, Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { addDoctor, credentialFromName, CREDENTIALS, ROLES, type Role } from '@/lib/care-team';
import type { NpiMatch } from '@/lib/npi';
import { usePeople } from '@/lib/people';
import { useCare } from '@/lib/use-care';

/**
 * Add a doctor (or the pharmacy) to the care team. The free NPI Registry lookup runs from the phone
 * ("Is this your doctor?"); picking a match fills in specialty, practice address, phone and fax.
 * "Save without looking up" keeps just what was typed.
 */
export default function DoctorAdd() {
  const c = useTheme();
  const t = useT();
  const { kind, name } = useLocalSearchParams<{ kind?: string; name?: string }>();
  const pharmacy = kind === 'pharmacy';
  const { active } = usePeople();
  const { care } = useCare(active);
  const [role, setRole] = useState<Role | null>(pharmacy ? 'pharmacist' : null);
  const [typed, setTyped] = useState(name ?? '');
  // MD unless they pick another, type one after the name, or the NPI Registry says otherwise.
  const [cred, setCred] = useState(credentialFromName(name ?? '') || 'MD');
  const firstOfKind = pharmacy ? !care?.pharmacy : !care?.doctors.length;
  const [primary, setPrimary] = useState(true);
  const [busy, setBusy] = useState(false);

  const save = async (m?: NpiMatch) => {
    if (busy) return;
    // "Jane Smith, NP": keep the name and the title apart.
    const nm = m?.name || (credentialFromName(typed) ? typed.trim().replace(/,?\s+\S+$/, '') : typed.trim());
    if (!nm) return;
    setBusy(true);
    try {
      const id = await addDoctor(
        active,
        {
          name: nm,
          credential: pharmacy ? undefined : m?.credential || credentialFromName(typed) || cred,
          kind: pharmacy ? 'pharmacy' : m?.org ? 'clinic' : 'doctor',
          role: pharmacy ? 'pharmacist' : (role ?? m?.role ?? null),
          specialty: m?.specialty,
          practice: m?.practice,
          address: m?.address,
          phone: m?.phone,
          fax: m?.fax,
          npi: m?.npi,
          isPrimary: firstOfKind || primary,
          lookedUp: !!m,
        },
        'typed',
      );
      if (id) router.replace(`/you/doctor/${id}` as never);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen noTopInset>
      <Stack.Screen key="opts" options={{ title: pharmacy ? t('care.addPharmacy') : t('care.addDoctor') }} />
      {/* The name comes first: it's what they came to type. The kind and title are folded, showing the pick. */}
      <GlassCard key="find" gap={10}>
        <DoctorLookup
          pharmacy={pharmacy}
          name={typed}
          onName={(v) => {
            setTyped(v);
            const found = credentialFromName(v);
            if (found) setCred(found);
          }}
          onPick={(m) => save(m)}
        />
      </GlassCard>
      {!pharmacy ? (
        <Disclosure
          key="role"
          tone="card"
          testID="doctor-add-role"
          title={t('care.role')}
          sub={<Text style={[Type.subheadline, { color: role ? c.text : c.textSecondary }]}>{role ? t(`care.role_${role}` as MessageKey) : t('care.roleNotSet')}</Text>}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {ROLES.filter((r) => r !== 'pharmacist').map((r) => (
              <ChoiceChip key={r} testID={`role-${r}`} label={t(`care.role_${r}` as MessageKey)} selected={role === r} onPress={() => setRole(role === r ? null : r)} />
            ))}
          </View>
        </Disclosure>
      ) : null}
      {!pharmacy ? (
        <Disclosure
          key="cred"
          tone="card"
          testID="doctor-add-cred"
          title={t('care.credQ')}
          sub={<Text style={[Type.subheadline, { color: c.text }]}>{cred}</Text>}>
          <Text style={[Type.subheadline, { color: c.textSecondary }]}>{t('care.credSub')}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {CREDENTIALS.filter((x) => x !== 'PharmD').map((x) => (
              <ChoiceChip key={x} testID={`cred-${x}`} label={x} selected={cred === x} onPress={() => setCred(x)} />
            ))}
          </View>
        </Disclosure>
      ) : null}
      <GlassCard key="typed" gap={10}>
        {!firstOfKind ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Text style={[Type.body, { color: c.text, flex: 1 }]}>{pharmacy ? t('care.makePrimaryPharmacy') : t('care.makePrimary')}</Text>
            <Switch value={primary} onValueChange={setPrimary} accessibilityLabel={pharmacy ? t('care.makePrimaryPharmacy') : t('care.makePrimary')} trackColor={{ true: c.primary }} />
          </View>
        ) : null}
        <GlassButton testID="doctor-save-typed" title={t('care.saveTyped')} variant="glass" loading={busy} disabled={!typed.trim()} onPress={() => save()} />
      </GlassCard>
      {!pharmacy ? (
        <Pressable key="specialist" testID="doctor-add-find-specialist" accessibilityRole="link" onPress={() => router.push('/you/find-specialist' as never)} style={{ minHeight: 44, justifyContent: 'center' }}>
          <Text style={{ color: c.link, fontWeight: '600' }}>{t('care.fsFromDoctorAdd')} ›</Text>
        </Pressable>
      ) : null}
    </Screen>
  );
}

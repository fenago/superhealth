import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Switch, Text, View } from 'react-native';

import { ChoiceChip } from '@/components/care-ui';
import { DoctorLookup } from '@/components/doctor-lookup';
import { GlassButton, GlassCard } from '@/components/glass';
import { Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { addDoctor, ROLES, type Role } from '@/lib/care-team';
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
  const firstOfKind = pharmacy ? !care?.pharmacy : !care?.doctors.length;
  const [primary, setPrimary] = useState(true);
  const [busy, setBusy] = useState(false);

  const save = async (m?: NpiMatch) => {
    if (busy) return;
    const nm = m?.name || typed.trim();
    if (!nm) return;
    setBusy(true);
    try {
      const id = await addDoctor(
        active,
        {
          name: nm,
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
      {!pharmacy ? (
        <GlassCard key="role" gap={10}>
          <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
            {t('care.role')}
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {ROLES.filter((r) => r !== 'pharmacist').map((r) => (
              <ChoiceChip key={r} testID={`role-${r}`} label={t(`care.role_${r}` as MessageKey)} selected={role === r} onPress={() => setRole(role === r ? null : r)} />
            ))}
          </View>
        </GlassCard>
      ) : null}
      <GlassCard key="find" gap={10}>
        <DoctorLookup name={typed} onName={setTyped} onPick={(m) => save(m)} />
      </GlassCard>
      <GlassCard key="typed" gap={10}>
        {!firstOfKind ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Text style={[Type.body, { color: c.text, flex: 1 }]}>{pharmacy ? t('care.makePrimaryPharmacy') : t('care.makePrimary')}</Text>
            <Switch value={primary} onValueChange={setPrimary} accessibilityLabel={pharmacy ? t('care.makePrimaryPharmacy') : t('care.makePrimary')} trackColor={{ true: c.primary }} />
          </View>
        ) : null}
        <GlassButton testID="doctor-save-typed" title={t('care.saveTyped')} variant="glass" loading={busy} disabled={!typed.trim()} onPress={() => save()} />
      </GlassCard>
    </Screen>
  );
}

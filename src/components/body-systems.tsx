import { Text, View } from 'react-native';

import { Disclosure, H, Pill } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import Engine, { type SysItem } from '@/lib/engine';

function Items({ items, empty }: { items: SysItem[]; empty: string }) {
  const c = useTheme();
  if (!items.length) return <Text style={{ color: c.textSecondary, fontSize: 14 }}>{empty}</Text>;
  return (
    <View style={{ gap: 12 }}>
      {items.map((x, i) => {
        const imp = Engine.IMP[x[2]];
        return (
          <View key={i} style={{ gap: 3 }}>
            <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <Text style={{ color: c.text, fontWeight: '700', fontSize: 15.5 }}>{x[0]}</Text>
              {imp ? <Pill kind={imp[0]} label={imp[1]} /> : null}
            </View>
            <Text style={{ color: c.text, fontSize: 14.5, lineHeight: 21 }}>{x[1]}</Text>
            <Text style={{ color: c.textSecondary, fontSize: 14, lineHeight: 20 }}>{x[3]}</Text>
          </View>
        );
      })}
    </View>
  );
}

/** "Your body, system by system": built from the artifact's SYS table. */
export function BodySystems() {
  const c = useTheme();
  const t = useT();
  return (
    <View style={{ gap: 10 }}>
      {Engine.SYS.map((s) => (
        <Disclosure
          key={s.id}
          testID={`sys-${s.id}`}
          tone="card"
          title={s.name}
          sub={<Text style={{ color: c.textSecondary, fontSize: 13.5 }}>{s.what}</Text>}>
          <H level={4}>{t('screens.sysBlood')}</H>
          <Items items={s.blood} empty={t('screens.sysBloodEmpty')} />
          <H level={4} style={{ marginTop: 6 }}>{t('screens.sysScans')}</H>
          <Items items={s.scans} empty={t('screens.sysScansEmpty')} />
          {s.care && s.care.length ? (
            <>
              <H level={4} style={{ marginTop: 6 }}>{t('screens.sysCare')}</H>
              <Items items={s.care} empty="" />
            </>
          ) : null}
        </Disclosure>
      ))}
    </View>
  );
}

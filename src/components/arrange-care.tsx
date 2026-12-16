import type { ReactNode } from 'react';
import { Modal, Pressable, ScrollView, Switch, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useReduceMotion } from '@/components/glass';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { applyLayout, moveSection, saveCareLayout, setSectionHidden, useCareLayout, type Move } from '@/lib/my-care-layout';

/**
 * My Care's section frame and the "Arrange My Care" sheet (lib/my-care-layout.ts). Every section has a header
 * with a fold chevron (folded: the title and a count) and a ⋯ button that opens the sheet. The sheet moves
 * sections with plain Move up / Move down buttons (no drag needed: older adults, VoiceOver) and shows or hides
 * each one, with Reset to default. Nothing animates, so Reduce Motion has nothing to stop.
 */

/** One section of My Care: a header (fold, count, one action, ⋯), then its content unless folded. */
export function CareSection({
  id,
  title,
  count,
  action,
  folded,
  onFold,
  onMenu,
  children,
}: {
  id: string;
  title: string;
  count?: number | string;
  action?: { label: string; onPress: () => void };
  folded: boolean;
  onFold: () => void;
  onMenu: () => void;
  children: ReactNode;
}) {
  const c = useTheme();
  const t = useT();
  return (
    <View style={{ gap: 8 }} testID={`care-sec-${id}`}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
        <Pressable
          testID={`care-fold-${id}`}
          accessibilityRole="button"
          accessibilityState={{ expanded: !folded }}
          accessibilityLabel={count ? `${title}, ${count}` : title}
          accessibilityHint={t('care.arFoldHint')}
          onPress={onFold}
          style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 }}>
          <Text importantForAccessibility="no" style={{ color: c.textSecondary, fontSize: 16, width: 16, textAlign: 'center' }}>
            {folded ? '▸' : '▾'}
          </Text>
          <Text accessibilityRole="header" style={[Type.title3, { color: c.text, flexShrink: 1 }]}>
            {title}
            {count ? <Text style={{ color: c.textSecondary }}> · {count}</Text> : null}
          </Text>
        </Pressable>
        {action && !folded ? (
          <Pressable accessibilityRole="button" accessibilityLabel={`${action.label}: ${title}`} hitSlop={8} onPress={action.onPress} style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 4 }}>
            <Text style={{ color: c.link, fontWeight: '700', fontSize: 15 }}>{action.label} ›</Text>
          </Pressable>
        ) : null}
        <Pressable
          testID={`care-menu-${id}`}
          accessibilityRole="button"
          accessibilityLabel={t('care.arMenu', { name: title })}
          hitSlop={4}
          onPress={onMenu}
          style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}>
          <Text importantForAccessibility="no" style={{ color: c.textSecondary, fontSize: 20, fontWeight: '800' }}>
            ⋯
          </Text>
        </Pressable>
      </View>
      {folded ? null : children}
    </View>
  );
}

/** "Hidden: Documents, About you · Show": hidden sections stay one tap away, so nothing gets lost. */
export function HiddenLine({ names, onShow }: { names: string[]; onShow: () => void }) {
  const c = useTheme();
  const t = useT();
  if (!names.length) return null;
  return (
    <Pressable testID="care-hidden" accessibilityRole="button" accessibilityLabel={`${t('care.arHidden')}: ${names.join(', ')}. ${t('care.arShow')}`} onPress={onShow} style={{ minHeight: 44, justifyContent: 'center' }}>
      <Text style={[Type.subheadline, { color: c.textSecondary }]}>
        {`${t('care.arHidden')}: ${names.join(', ')} · `}
        <Text style={{ color: c.link, fontWeight: '700' }}>{t('care.arShow')}</Text>
      </Text>
    </Pressable>
  );
}

/** A small text button for the sheet; dimmed and skipped by VoiceOver's action when it can't move. */
function SmallBtn({ label, a11y, onPress, disabled, testID }: { label: string; a11y: string; onPress: () => void; disabled?: boolean; testID?: string }) {
  const c = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={a11y}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{ minHeight: 44, paddingHorizontal: 12, justifyContent: 'center', borderRadius: Radius.pill, borderWidth: 1, borderColor: c.glassStroke, opacity: disabled ? 0.35 : 1 }}>
      <Text style={{ color: c.text, fontWeight: '700', fontSize: 15 }}>{label}</Text>
    </Pressable>
  );
}

/** The Arrange My Care sheet: every section with Move up / Move down and a Show switch, then Reset to default. */
export function ArrangeSheet({ visible, onClose, sections, names, focus }: { visible: boolean; onClose: () => void; sections: readonly string[]; names: Record<string, string>; focus?: string | null }) {
  const c = useTheme();
  const t = useT();
  const insets = useSafeAreaInsets();
  const still = useReduceMotion();
  const saved = useCareLayout();
  const a = applyLayout(sections, saved);
  const hidden = new Set(a.hidden);
  const move = (id: string, m: Move) => saveCareLayout(moveSection(sections, saved, id, m)).catch(() => {});
  const show = (id: string, on: boolean) => saveCareLayout(setSectionHidden(sections, saved, id, !on)).catch(() => {});
  return (
    <Modal visible={visible} animationType={still ? 'none' : 'slide'} presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: c.background }} testID="arrange-sheet">
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingTop: 16, paddingBottom: 8, gap: 10 }}>
          <Text accessibilityRole="header" style={{ color: c.text, fontSize: 22, fontWeight: '700', flex: 1 }}>
            {t('care.arTitle')}
          </Text>
          <Pressable testID="arrange-done" accessibilityRole="button" accessibilityLabel={t('care.arDone')} hitSlop={8} onPress={onClose} style={{ minHeight: 44, justifyContent: 'center' }}>
            <Text style={{ color: c.link, fontSize: 17, fontWeight: '700' }}>{t('care.arDone')}</Text>
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 24, gap: 10 }}>
          <Text style={[Type.subheadline, { color: c.textSecondary }]}>{t('care.arSub')}</Text>
          <Text style={[Type.footnote, { color: c.textSecondary, fontWeight: '600' }]}>{t('care.arAlways')}</Text>
          {a.order.map((id, i) => {
            const name = names[id] ?? id;
            const on = !hidden.has(id);
            return (
              <View
                key={id}
                testID={`arrange-row-${id}`}
                style={{ gap: 8, padding: 12, borderRadius: Radius.md, backgroundColor: c.backgroundElement, borderWidth: focus === id ? 2 : 0, borderColor: c.primary, opacity: on ? 1 : 0.75 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <View style={{ flex: 1 }}>
                    <Text style={[Type.headline, { color: c.text }]}>{name}</Text>
                    <Text style={[Type.footnote, { color: c.textSecondary }]}>
                      {on ? t('care.arPos', { n: String(i + 1), total: String(a.order.length) }) : t('care.arHidden')}
                    </Text>
                  </View>
                  <Text importantForAccessibility="no" style={[Type.footnote, { color: c.textSecondary }]}>
                    {t('care.arShow')}
                  </Text>
                  <Switch testID={`arrange-show-${id}`} accessibilityLabel={`${t('care.arShow')}: ${name}`} value={on} onValueChange={(v) => show(id, v)} />
                </View>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  <SmallBtn testID={`arrange-up-${id}`} label={`↑ ${t('care.arUp')}`} a11y={`${t('care.arUp')}: ${name}`} disabled={i === 0} onPress={() => move(id, 'up')} />
                  {i > 0 ? <SmallBtn testID={`arrange-top-${id}`} label={`⤒ ${t('care.arTop')}`} a11y={`${t('care.arTop')}: ${name}`} onPress={() => move(id, 'top')} /> : null}
                  <SmallBtn testID={`arrange-down-${id}`} label={`↓ ${t('care.arDown')}`} a11y={`${t('care.arDown')}: ${name}`} disabled={i === a.order.length - 1} onPress={() => move(id, 'down')} />
                </View>
              </View>
            );
          })}
          <Pressable
            testID="arrange-reset"
            accessibilityRole="button"
            onPress={() => saveCareLayout(null).catch(() => {})}
            style={{ minHeight: 48, justifyContent: 'center', alignItems: 'center', borderRadius: Radius.pill, borderWidth: 1, borderColor: c.glassStroke, marginTop: 8 }}>
            <Text style={{ color: c.link, fontWeight: '700', fontSize: 17 }}>{t('care.arReset')}</Text>
          </Pressable>
        </ScrollView>
      </View>
    </Modal>
  );
}

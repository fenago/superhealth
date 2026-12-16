import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native';

import { AddRecordSheet } from '@/components/add-record';
import { Icon } from '@/components/calm';
import { EmergencyLink } from '@/components/safety-bar';
import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { press } from '@/lib/haptics';
import { openVoiceMode, useVoicePrefs } from '@/lib/voice-mode';

type CornerProps = { compact?: boolean; color?: string; style?: StyleProp<ViewStyle> };

/** One round button for the top-right corner. In a header (`compact`) the system draws the chrome; elsewhere it's a small glass circle. */
function CornerButton({ compact, color, style, sf, testID, label, hint, onPress }: CornerProps & { sf: string; testID: string; label: string; hint: string; onPress: () => void }) {
  const c = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      hitSlop={6}
      onPress={() => {
        press();
        onPress();
      }}
      style={({ pressed }) => [
        {
          minWidth: 44,
          minHeight: 44,
          alignItems: 'center',
          justifyContent: 'center',
          paddingHorizontal: compact ? 4 : 0,
          borderRadius: Radius.pill,
          borderWidth: compact ? 0 : 1,
          borderColor: c.line,
          backgroundColor: compact ? 'transparent' : c.glassFill,
          opacity: pressed ? 0.7 : 1,
        },
        style,
      ]}>
      <Icon sf={sf} size={19} color={color ?? c.accent} />
    </Pressable>
  );
}

/** Magic Snap, one tap from every screen: a camera button in the same top-right spot everywhere. */
export function SnapButton(p: CornerProps) {
  const t = useT();
  return <CornerButton {...p} sf="camera.fill" testID="snap-button" label={t('screens.tileSnap')} hint={t('screens.tileSnapSub')} onPress={() => router.push('/tools/snap' as never)} />;
}

/** Talk to Super Health from every screen: opens the chat over this screen and starts listening. */
export function TalkButton(p: CornerProps) {
  const t = useT();
  return <CornerButton {...p} sf="mic.fill" testID="talk-button" label={t('voice.fab')} hint={t('voice.fabHint')} onPress={() => openVoiceMode(true)} />;
}

/** Every tool, searchable: opens the Every tool page with its search box ready to type. */
export function SearchButton(p: CornerProps) {
  const t = useT();
  return <CornerButton {...p} sf="magnifyingglass" testID="search-button" label={t('tools.searchChip')} hint={t('tools.searchChipHint')} onPress={() => router.push({ pathname: '/tools', params: { search: '1' } } as never)} />;
}

/** Add a record from every screen: a photo, a file (PDF, Word, a hospital or VA download), talking or typing. */
export function AddRecordButton(p: CornerProps) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <CornerButton {...p} sf="plus" testID="add-record-button" label={t('care.addTitle')} hint={t('care.addSub')} onPress={() => setOpen(true)} />
      <AddRecordSheet visible={open} onClose={() => setOpen(false)} />
    </>
  );
}

/** The top-right corner of a screen without a header: search every tool, talk, Magic Snap, then "Emergency?". */
export function TopActions({ style }: { style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 8 }, style]}>
      <AddRecordButton />
      <SearchButton />
      <TalkButton />
      <SnapButton />
      <EmergencyLink />
    </View>
  );
}

/**
 * How many header buttons fit and still leave the title room to be read: the back arrow and the
 * "Emergency?" link always stay; Talk goes first when the floating chat button is on (it opens the
 * same chat), then Add. At font scale 1.3 on a 411 dp wide Android phone only Search and Snap stay
 * next to Emergency, so "Chat with…" and "Everything" are no longer cut to a few letters.
 */
export function headerButtonsFor(width: number, fontScale: number, fab: boolean): { add: boolean; talk: boolean } {
  // Room the title needs: about 12 characters of the 20-point title at this font scale.
  const title = 12 * 11 * Math.max(1, fontScale);
  const room = (n: number) => width - 56 /* back */ - 24 /* margins */ - 56 /* Emergency */ - n * 44;
  if (room(4) >= title) return { add: true, talk: true };
  if (fab && room(3) >= title) return { add: true, talk: false };
  return { add: false, talk: !fab && room(3) >= title };
}

/** The header's right side on every screen that has one (fewer buttons when the title needs the room). */
export function HeaderActions() {
  const { width, fontScale } = useWindowDimensions();
  const { fab } = useVoicePrefs();
  const show = headerButtonsFor(width, fontScale, fab);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
      {show.add ? <AddRecordButton compact /> : null}
      <SearchButton compact />
      {show.talk ? <TalkButton compact /> : null}
      <SnapButton compact />
      <EmergencyLink compact />
    </View>
  );
}

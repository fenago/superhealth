import { router } from 'expo-router';
import { useState } from 'react';
import { Platform, Pressable, Text, useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native';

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

/** Search my health: one search over the person's own record and the app's tools (app/(home,you,map,more,ask)/search.tsx). */
export function SearchButton(p: CornerProps) {
  const t = useT();
  return <CornerButton {...p} sf="magnifyingglass" testID="search-button" label={t('search.title')} hint={t('search.hint')} onPress={() => router.push('/search' as never)} />;
}

/** "Everything Super Health can do": the grid of every tool, in the same spot as on Home. */
export function EverythingButton(p: CornerProps) {
  const t = useT();
  return <CornerButton {...p} sf="square.grid.2x2" testID="everything-button" label={t('home.everything')} hint={t('tools.mEverythingSub')} onPress={() => router.push('/tools' as never)} />;
}

/** Body basics (weight, height, habits), one tap from the top. */
export function BodyButton(p: CornerProps) {
  const t = useT();
  return <CornerButton {...p} sf="scalemass" testID="body-button" label={t('home.topBodyLabel')} hint={t('home.topBodyHint')} onPress={() => router.push('/you/profile' as never)} />;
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

/** The top-right corner of a screen without a header: add a record, Search my health, every tool, talk, Magic Snap, then "Emergency?". */
export function TopActions({ style }: { style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 6 }, style]}>
      <AddRecordButton />
      <BodyButton />
      <SearchButton />
      <EverythingButton />
      <TalkButton />
      <SnapButton />
      <EmergencyLink />
    </View>
  );
}

/**
 * How many header buttons fit and still leave the title room to be read: the back arrow and the
 * "Emergency?" link always stay; Talk goes first when the floating chat button is on (it opens the
 * same chat), then Everything, then Add. At font scale 1.3 on a 411 dp wide Android phone only Search and Snap stay
 * next to Emergency, so "Chat with…" and "Everything" are no longer cut to a few letters.
 */
export function headerButtonsFor(width: number, fontScale: number, fab: boolean): { add: boolean; talk: boolean; all: boolean } {
  // Room the title needs: about 10 characters of the 20-point title at this font scale (a longer title wraps
  // to two lines and shrinks a little, see stack-options.ts).
  const title = 10 * 11 * Math.max(1, fontScale);
  const room = (n: number) => width - 56 /* back */ - 24 /* margins */ - 56 /* Emergency */ - n * 44;
  // Search and Snap always show. Then, as room allows: Everything (the grid of every tool, as on Home), then Add,
  // then Talk (dropped first when the floating chat button is on, since that opens the same chat).
  if (room(5) >= title) return { add: true, talk: true, all: true };
  if (room(4) >= title) return { add: true, talk: false, all: true };
  if (room(3) >= title) return { add: false, talk: false, all: true };
  return { add: false, talk: false, all: false };
}

/** The widest a header title can be next to the buttons (back arrow on the left, glass group on the right). */
export function headerTitleWidth(width: number, fontScale: number, fab: boolean): number {
  const show = headerButtonsFor(width, fontScale, fab);
  const n = 2 + [show.add, show.all, show.talk].filter(Boolean).length;
  return Math.max(84, width - 76 - 28 - (n * 46 + 52));
}

/** A header title that wraps to two lines and shrinks a little, instead of running under the buttons. */
export function HeaderTitle({ children }: { children: string }) {
  const c = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const { fab } = useVoicePrefs();
  const ios = Platform.OS === 'ios';
  return (
    <Text
      accessibilityRole="header"
      numberOfLines={2}
      adjustsFontSizeToFit
      minimumFontScale={0.75}
      maxFontSizeMultiplier={1.4}
      style={{ color: c.text, fontSize: ios ? 17 : 20, fontWeight: ios ? '600' : '500', flexShrink: 1, maxWidth: headerTitleWidth(width, fontScale, fab) }}>
      {children}
    </Text>
  );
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
      {show.all ? <EverythingButton compact /> : null}
      {show.talk ? <TalkButton compact /> : null}
      <SnapButton compact />
      <EmergencyLink compact />
    </View>
  );
}

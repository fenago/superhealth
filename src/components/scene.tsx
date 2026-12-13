/**
 * One calm scene for the whole app, chosen only by the time of day (sunrise on the ocean, gulls over
 * calm water, blue-hour sunset, stars over a lake). The three promises are told apart by color and
 * icon, never by wallpaper, so moving between screens never feels like leaving the house.
 *
 * - Dark: the slow video with a scrim, so white text stays 4.5:1+ (WCAG AA) even with the sun behind it.
 * - Still picture first, so the screen never flashes; the video fades in over it, and only after the
 *   phone has told us Reduce Motion is off.
 * - Reduce Motion, Reduce Transparency or "Moving backgrounds" off (More): the still picture only.
 * - Light (calm paper): no video, no photo, just a pale time-of-day wash on paper.
 * - Only the screen you are looking at plays; the rest pause. Muted, mixes with your music.
 */
import { GlassView } from 'expo-glass-effect';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useIsFocused } from 'expo-router';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEffect, useState, type PropsWithChildren } from 'react';
import { AppState, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { NATIVE_GLASS, useMotionSettled, useReduceMotion, useReduceTransparency } from '@/components/glass';
import { Colors } from '@/constants/theme';
import { activeScheme, useThemePref } from '@/lib/theme-pref';

export type When = 'dawn' | 'day' | 'dusk' | 'night';

const SCENES: Record<When, { video: number; still: number }> = {
  dawn: { video: require('../../assets/scenes/dawn.mp4'), still: require('../../assets/scenes/dawn.jpg') },
  day: { video: require('../../assets/scenes/day.mp4'), still: require('../../assets/scenes/day.jpg') },
  dusk: { video: require('../../assets/scenes/dusk.mp4'), still: require('../../assets/scenes/dusk.jpg') },
  night: { video: require('../../assets/scenes/night.mp4'), still: require('../../assets/scenes/night.jpg') },
};

/** Pale washes for the calm light look, one per time of day. Text tokens stay 5:1+ on each. */
const PAPER: Record<When, readonly [string, string]> = {
  dawn: ['#FAF0E6', '#F5F2EC'],
  day: ['#EBF2F8', '#F5F2EC'],
  dusk: ['#F1ECF6', '#F5F2EC'],
  night: ['#EAECF2', '#F5F2EC'],
};

/** Kept for callers that still pass a kind: every place now gets the same time-of-day scene. */
export type SceneKind = When;
export const sceneFor = (_path?: string): When => timeOfDay();

export function timeOfDay(h = new Date().getHours()): When {
  if (h >= 5 && h < 10) return 'dawn';
  if (h >= 10 && h < 17) return 'day';
  if (h >= 17 && h < 20) return 'dusk';
  return 'night';
}

function SceneView({ playing, dim, forceStill }: { playing: boolean; dim: boolean; forceStill?: boolean }) {
  const [when] = useState<When>(() => timeOfDay());
  const { scheme } = useThemePref();
  const reduceMotion = useReduceMotion();
  const reduceTransparency = useReduceTransparency();
  const settled = useMotionSettled();
  const light = scheme === 'light';
  // Until the phone answers "is Reduce Motion on?", hold the still picture so video never flashes.
  const still = light || reduceMotion || reduceTransparency || !settled || !!forceStill;
  const [active, setActive] = useState(AppState.currentState === 'active');
  const player = useVideoPlayer(still ? null : SCENES[when].video, (p) => {
    p.loop = true;
    p.muted = true;
    p.audioMixingMode = 'mixWithOthers';
  });

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => setActive(s === 'active'));
    return () => sub.remove();
  }, []);

  const run = !still && playing && active;
  useEffect(() => {
    if (still) return;
    if (run) player.play();
    else player.pause();
  }, [run, still, player]);

  if (light)
    return (
      <View style={[StyleSheet.absoluteFill, { pointerEvents: 'none', backgroundColor: Colors.light.meshBase }]}>
        <LinearGradient colors={PAPER[when]} locations={[0, 0.55]} style={StyleSheet.absoluteFill} />
      </View>
    );

  return (
    <View style={[StyleSheet.absoluteFill, { pointerEvents: 'none', overflow: 'hidden', backgroundColor: Colors.dark.background }]}>
      <Image source={SCENES[when].still} contentFit="cover" style={StyleSheet.absoluteFill} transition={0} />
      {still ? null : (
        <VideoView
          player={player}
          contentFit="cover"
          nativeControls={false}
          allowsPictureInPicture={false}
          surfaceType="textureView"
          useExoShutter={false}
          style={StyleSheet.absoluteFill}
        />
      )}
      {/* Scrim: strongest at the top where headings sit (about 5.5:1 for white over a white sun), lighter in
          the middle where content sits on Frost, darker again at the bottom for the tab bar. */}
      <LinearGradient
        colors={['rgba(8,10,18,0.72)', 'rgba(8,10,18,0.62)', 'rgba(8,10,18,0.4)', 'rgba(8,10,18,0.4)', 'rgba(8,10,18,0.7)']}
        locations={[0, 0.26, 0.45, 0.62, 1]}
        style={StyleSheet.absoluteFill}
      />
      {/* Screens full of text: darker still, so 88% white body text is 5.5:1+ anywhere on screen. */}
      {dim ? <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(12,12,20,0.6)' }]} /> : null}
    </View>
  );
}

/** The scenery behind a screen inside the app's navigation. Plays only while that screen is in front. */
export function Scene({ dim = false }: { dim?: boolean; kind?: SceneKind }) {
  const focused = useIsFocused();
  return <SceneView playing={focused} dim={dim} />;
}

/** The scenery for overlays outside the navigation (welcome screens). Always plays. */
export function FreeScene({ dim = false, still = false }: { dim?: boolean; still?: boolean }) {
  return <SceneView playing dim={dim} forceStill={still} />;
}

const ON_DARK = { text: '#FFFFFF', soft: 'rgba(255,255,255,0.92)', faint: 'rgba(255,255,255,0.8)' } as const;
const ON_LIGHT = { text: Colors.light.text, soft: '#2F3640', faint: Colors.light.textSecondary } as const;

/**
 * Text and icon colors on the scene. Follows light and dark: read the fields at render time
 * (`OnScene.text`), don't copy them into module constants.
 */
export const OnScene = {
  get text() {
    return activeScheme() === 'light' ? ON_LIGHT.text : ON_DARK.text;
  },
  get soft() {
    return activeScheme() === 'light' ? ON_LIGHT.soft : ON_DARK.soft;
  },
  get faint() {
    return activeScheme() === 'light' ? ON_LIGHT.faint : ON_DARK.faint;
  },
};

/** A soft shadow under white text on the scene, so it reads even over the sun. None on paper. */
export const sceneShadow = {
  get textShadowColor() {
    return activeScheme() === 'light' ? 'transparent' : 'rgba(0,0,0,0.5)';
  },
  textShadowOffset: { width: 0, height: 1 },
  get textShadowRadius() {
    return activeScheme() === 'light' ? 0 : 6;
  },
};

/**
 * Frosted glass over the scene: real Liquid Glass on iOS 26, a see-through dark fill elsewhere,
 * a solid fill with Reduce Transparency, and a white paper card in the light look.
 * `dark` adds a deeper backing for small text sitting on bright scenery (Home tiles).
 * Fallback fills are dark enough that white text is 4.5:1+ even over a white sun.
 */
export function Frost({ children, style, radius = 20, dark }: PropsWithChildren<{ style?: StyleProp<ViewStyle>; radius?: number; dark?: boolean }>) {
  const solid = useReduceTransparency();
  const { scheme } = useThemePref();
  if (scheme === 'light')
    return (
      <View
        style={[
          { borderRadius: radius, overflow: 'hidden', backgroundColor: solid ? '#FFFFFF' : Colors.light.glassFill, borderWidth: 1, borderColor: Colors.light.line },
          style,
        ]}>
        {children}
      </View>
    );
  if (NATIVE_GLASS && !solid)
    return (
      <GlassView glassEffectStyle="regular" colorScheme="dark" tintColor="rgba(10,12,20,0.4)" style={[{ borderRadius: radius, overflow: 'hidden' }, style]}>
        <View style={[StyleSheet.absoluteFill, { pointerEvents: 'none', backgroundColor: dark ? 'rgba(10,12,20,0.5)' : 'rgba(10,12,20,0.3)' }]} />
        {children}
      </GlassView>
    );
  return (
    <View
      style={[
        {
          borderRadius: radius,
          overflow: 'hidden',
          backgroundColor: solid ? 'rgba(30,32,40,0.96)' : dark ? 'rgba(14,16,26,0.7)' : 'rgba(14,16,26,0.6)',
          borderWidth: 1,
          borderColor: 'rgba(255,255,255,0.18)',
        },
        style,
      ]}>
      {children}
    </View>
  );
}

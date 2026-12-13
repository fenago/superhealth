/**
 * TIDE-style scenery: a full-screen, slow-moving nature video behind every screen. Each kind of page
 * gets its own place (rain, forest, sunset, waves), and Home follows the time of day (dawn, day, dusk,
 * night), so the app never feels like one wallpaper.
 *
 * - Dark: the video with a scrim, so white text stays 4.5:1+ (WCAG AA) even with the sun behind it.
 * - Light: the same moving scene under a pale paper scrim, so dark text stays 5:1+ over it.
 * - Still picture first, so the screen never flashes; the video plays over it once the phone has
 *   said Reduce Motion is off (a moment after launch).
 * - Reduce Motion, Reduce Transparency or "Moving backgrounds" off (More): the still picture only.
 * - Only the screen you are looking at plays; the rest pause. Muted, mixes with your music.
 */
import { GlassView } from 'expo-glass-effect';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useIsFocused, usePathname } from 'expo-router';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEffect, useState, type PropsWithChildren } from 'react';
import { AppState, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { NATIVE_GLASS, useMotionSettled, useReduceMotion, useReduceTransparency } from '@/components/glass';
import { Colors } from '@/constants/theme';
import { FEATURES, type GroupId } from '@/lib/features';
import { activeScheme, useThemePref } from '@/lib/theme-pref';

const SCENES = {
  dawn: { video: require('../../assets/scenes/dawn.mp4'), still: require('../../assets/scenes/dawn.jpg') },
  day: { video: require('../../assets/scenes/day.mp4'), still: require('../../assets/scenes/day.jpg') },
  dusk: { video: require('../../assets/scenes/dusk.mp4'), still: require('../../assets/scenes/dusk.jpg') },
  night: { video: require('../../assets/scenes/night.mp4'), still: require('../../assets/scenes/night.jpg') },
  rain: { video: require('../../assets/scenes/rain.mp4'), still: require('../../assets/scenes/rain.jpg') },
  forest: { video: require('../../assets/scenes/forest.mp4'), still: require('../../assets/scenes/forest.jpg') },
  sunset: { video: require('../../assets/scenes/sunset.mp4'), still: require('../../assets/scenes/sunset.jpg') },
  waves: { video: require('../../assets/scenes/waves.mp4'), still: require('../../assets/scenes/waves.jpg') },
} as const;

export type SceneKind = keyof typeof SCENES;
export type When = 'dawn' | 'day' | 'dusk' | 'night';

/** Each kind of page gets its own place, so the app never feels like one wallpaper. */
const BY_GROUP: Record<GroupId, SceneKind> = { money: 'sunset', care: 'waves', meds: 'forest', body: 'rain', ai: 'night', app: 'dusk' };

export function sceneFor(path: string = ''): SceneKind {
  if (path === '/' || path === '') return timeOfDay();
  if (path.startsWith('/guide')) return 'forest';
  if (path.startsWith('/more')) return 'dusk';
  if (path === '/tools') return 'waves';
  const f = FEATURES.find((x) => x.route.split('?')[0] === path);
  return f?.group ? BY_GROUP[f.group] : 'waves';
}

export function timeOfDay(h = new Date().getHours()): When {
  if (h >= 5 && h < 10) return 'dawn';
  if (h >= 10 && h < 17) return 'day';
  if (h >= 17 && h < 20) return 'dusk';
  return 'night';
}

/** Light look: a pale paper scrim over the scene. At 0.86 paper, even a black frame reads as about #D3D0CB,
 * so Colors.light text stays 10:1+ and textSecondary (#4A525C) 5:1+ anywhere on screen. */
const PAPER_SCRIM = ['rgba(245,242,236,0.9)', 'rgba(245,242,236,0.86)', 'rgba(245,242,236,0.86)', 'rgba(245,242,236,0.9)'] as const;

function SceneView({ playing, dim, kind, forceStill }: { playing: boolean; dim: boolean; kind?: SceneKind; forceStill?: boolean }) {
  const path = usePathname();
  const [where] = useState<SceneKind>(() => kind ?? sceneFor(path));
  const { scheme } = useThemePref();
  const reduceMotion = useReduceMotion();
  const reduceTransparency = useReduceTransparency();
  const settled = useMotionSettled();
  const light = scheme === 'light';
  // Motion is held only for Reduce Motion / Reduce Transparency / Moving backgrounds off. Until the phone
  // answers "is Reduce Motion on?" (a moment after launch) the still shows, so video never flashes.
  const still = reduceMotion || reduceTransparency || !settled || !!forceStill;
  const [active, setActive] = useState(AppState.currentState === 'active');
  const player = useVideoPlayer(still ? null : SCENES[where].video, (p) => {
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

  return (
    <View style={[StyleSheet.absoluteFill, { pointerEvents: 'none', overflow: 'hidden', backgroundColor: light ? Colors.light.meshBase : Colors.dark.background }]}>
      <Image source={SCENES[where].still} contentFit="cover" style={StyleSheet.absoluteFill} transition={0} />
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
      {light ? (
        <>
          <LinearGradient colors={PAPER_SCRIM} locations={[0, 0.3, 0.7, 1]} style={StyleSheet.absoluteFill} />
          {dim ? <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(245,242,236,0.5)' }]} /> : null}
        </>
      ) : (
        <>
          {/* Scrim: strongest at the top where headings sit (about 5.5:1 for white over a white sun), lighter in
              the middle where content sits on Frost, darker again at the bottom for the tab bar. */}
          <LinearGradient
            colors={['rgba(8,10,18,0.72)', 'rgba(8,10,18,0.62)', 'rgba(8,10,18,0.4)', 'rgba(8,10,18,0.4)', 'rgba(8,10,18,0.7)']}
            locations={[0, 0.26, 0.45, 0.62, 1]}
            style={StyleSheet.absoluteFill}
          />
          {/* Screens full of text: darker still, so 88% white body text is 5.5:1+ anywhere on screen. */}
          {dim ? <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(12,12,20,0.6)' }]} /> : null}
        </>
      )}
    </View>
  );
}

/** The scenery behind a screen inside the app's navigation. Plays only while that screen is in front.
 * `kind` picks the place; without it the screen's route picks it (see sceneFor). */
export function Scene({ dim = false, kind }: { dim?: boolean; kind?: SceneKind }) {
  const focused = useIsFocused();
  return <SceneView playing={focused} dim={dim} kind={kind} />;
}

/** The scenery for overlays outside the navigation (welcome screens). Always plays. */
export function FreeScene({ dim = false, still = false, kind }: { dim?: boolean; still?: boolean; kind?: SceneKind }) {
  return <SceneView playing dim={dim} kind={kind} forceStill={still} />;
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

/**
 * TIDE-style scenery: a full-screen, slow-moving nature video that follows the time of day
 * (sunrise on the ocean, gulls over calm water, blue-hour sunset, stars over a lake).
 * White text and frosted glass sit on top (Dark), or ink on a pale mist with light glass (Light).
 *
 * - Still picture first, so the screen never flashes; the video fades in over it.
 * - "Moving backgrounds" off (More) or the phone's Reduce Motion on: the still picture only.
 * - Only the screen you are looking at plays; the rest pause. Muted, mixes with your music.
 */
import { GlassView } from 'expo-glass-effect';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useIsFocused, usePathname } from 'expo-router';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEffect, useState, type PropsWithChildren } from 'react';
import { AppState, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { NATIVE_GLASS, useReduceMotion, useReduceTransparency } from '@/components/glass';
import { FEATURES, type GroupId } from '@/lib/features';
import { currentScheme, useThemePref } from '@/lib/theme-pref';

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

/** Each kind of page gets its own place, so the app never feels like one wallpaper. */
const BY_GROUP: Record<GroupId, SceneKind> = { money: 'sunset', care: 'waves', meds: 'forest', body: 'rain', ai: 'night', app: 'dusk' };

export function sceneFor(path: string): SceneKind {
  if (path === '/' || path === '') return timeOfDay();
  if (path.startsWith('/you')) return timeOfDay();
  if (path.startsWith('/ask')) return 'night';
  if (path.startsWith('/guide')) return 'forest';
  if (path.startsWith('/more')) return 'dusk';
  if (path === '/tools') return 'waves';
  const f = FEATURES.find((x) => x.route.split('?')[0] === path);
  return f?.group ? BY_GROUP[f.group] : 'waves';
}

export type When = 'dawn' | 'day' | 'dusk' | 'night';

export function timeOfDay(h = new Date().getHours()): When {
  if (h >= 5 && h < 10) return 'dawn';
  if (h >= 10 && h < 17) return 'day';
  if (h >= 17 && h < 20) return 'dusk';
  return 'night';
}

function SceneView({ playing, dim, kind, forceStill }: { playing: boolean; dim: boolean; kind?: SceneKind; forceStill?: boolean }) {
  const path = usePathname();
  const [when] = useState<SceneKind>(() => kind ?? sceneFor(path));
  const reduceMotion = useReduceMotion();
  const light = useThemePref().scheme === 'light';
  const still = reduceMotion || !!forceStill;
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

  return (
    <View style={[StyleSheet.absoluteFill, { pointerEvents: 'none', overflow: 'hidden', backgroundColor: '#2A2229' }]}>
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
      {light ? (
        // Light: a pale morning-mist wash, so dark text reads (at least 4.8:1 even over the darkest frame).
        <LinearGradient colors={['rgba(246,248,250,0.74)', 'rgba(246,248,250,0.62)', 'rgba(246,248,250,0.52)', 'rgba(246,248,250,0.56)', 'rgba(246,248,250,0.76)']} locations={[0, 0.17, 0.36, 0.5, 1]} style={StyleSheet.absoluteFill} />
      ) : (
        // Dark: soft vignette so white text always reads
        <LinearGradient colors={['rgba(8,10,18,0.6)', 'rgba(8,10,18,0.42)', 'rgba(8,10,18,0.12)', 'rgba(8,10,18,0.18)', 'rgba(8,10,18,0.62)']} locations={[0, 0.17, 0.36, 0.5, 1]} style={StyleSheet.absoluteFill} />
      )}
      {/* screens full of text: a deeper wash, so every line reads */}
      {dim ? <View style={[StyleSheet.absoluteFill, { backgroundColor: light ? 'rgba(246,248,250,0.5)' : 'rgba(12,12,20,0.5)' }]} /> : null}
    </View>
  );
}

/** The scenery behind a screen inside the app's navigation. Plays only while that screen is in front. */
export function Scene({ dim = false, kind }: { dim?: boolean; kind?: SceneKind }) {
  const focused = useIsFocused();
  return <SceneView playing={focused} dim={dim} kind={kind} />;
}

/** The scenery for overlays outside the navigation (welcome screens). Always plays. */
export function FreeScene({ dim = false, still = false }: { dim?: boolean; still?: boolean }) {
  return <SceneView playing dim={dim} forceStill={still} />;
}

const ON_SCENE = {
  dark: { text: '#FFFFFF', soft: 'rgba(255,255,255,0.92)', faint: 'rgba(255,255,255,0.72)' },
  // Ink on the pale light wash: #0D1117 / #2B323B / #4B535C, all 7:1+ on the wash.
  light: { text: '#0D1117', soft: '#2B323B', faint: '#4B535C' },
} as const;

/** Text and icon colors on the scene: white in Dark, ink in Light. */
export const OnScene = {
  get text(): string {
    return ON_SCENE[currentScheme()].text;
  },
  get soft(): string {
    return ON_SCENE[currentScheme()].soft;
  },
  get faint(): string {
    return ON_SCENE[currentScheme()].faint;
  },
};

/** A soft shadow under scene text, so it reads even over the sun (a light halo in Light). */
export const sceneShadow = {
  get textShadowColor(): string {
    return currentScheme() === 'light' ? 'rgba(255,255,255,0.7)' : 'rgba(0,0,0,0.45)';
  },
  textShadowOffset: { width: 0, height: 1 },
  textShadowRadius: 6,
};

/**
 * Frosted glass over the scene: real Liquid Glass on iOS 26, a see-through white elsewhere.
 * Reduce Transparency: a solid dark fill.
 */
/** `dark` adds a deeper backing for small text sitting on bright scenery (Home tiles). */
export function Frost({ children, style, radius = 20, dark }: PropsWithChildren<{ style?: StyleProp<ViewStyle>; radius?: number; dark?: boolean }>) {
  const solid = useReduceTransparency();
  const light = useThemePref().scheme === 'light';
  if (NATIVE_GLASS && !solid)
    return (
      <GlassView
        glassEffectStyle="regular"
        colorScheme={light ? 'light' : 'dark'}
        tintColor={light ? 'rgba(255,255,255,0.5)' : 'rgba(10,12,20,0.35)'}
        style={[{ borderRadius: radius, overflow: 'hidden' }, style]}>
        {dark ? <View style={[StyleSheet.absoluteFill, { pointerEvents: 'none', backgroundColor: light ? 'rgba(255,255,255,0.5)' : 'rgba(10,12,20,0.42)' }]} /> : null}
        {children}
      </GlassView>
    );
  const fill = light
    ? solid ? 'rgba(255,255,255,0.96)' : dark ? 'rgba(255,255,255,0.82)' : 'rgba(255,255,255,0.7)'
    : solid ? 'rgba(30,32,40,0.92)' : dark ? 'rgba(14,16,26,0.62)' : 'rgba(14,16,26,0.46)';
  return (
    <View
      style={[
        {
          borderRadius: radius,
          overflow: 'hidden',
          backgroundColor: fill,
          borderWidth: 1,
          borderColor: light ? 'rgba(255,255,255,0.95)' : 'rgba(255,255,255,0.18)',
        },
        style,
      ]}>
      {children}
    </View>
  );
}

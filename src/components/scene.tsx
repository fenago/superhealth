/**
 * TIDE-style scenery: a full-screen, slow-moving nature video that follows the time of day
 * (sunrise on the ocean, gulls over calm water, blue-hour sunset, stars over a lake).
 * White text and frosted glass sit on top.
 *
 * - Still picture first, so the screen never flashes; the video fades in over it.
 * - "Moving backgrounds" off (More) or the phone's Reduce Motion on: the still picture only.
 * - Only the screen you are looking at plays; the rest pause. Muted, mixes with your music.
 */
import { GlassView } from 'expo-glass-effect';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useIsFocused } from 'expo-router';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEffect, useState, type PropsWithChildren } from 'react';
import { AppState, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { NATIVE_GLASS, useReduceMotion, useReduceTransparency } from '@/components/glass';

const SCENES = {
  dawn: { video: require('../../assets/scenes/dawn.mp4'), still: require('../../assets/scenes/dawn.jpg') },
  day: { video: require('../../assets/scenes/day.mp4'), still: require('../../assets/scenes/day.jpg') },
  dusk: { video: require('../../assets/scenes/dusk.mp4'), still: require('../../assets/scenes/dusk.jpg') },
  night: { video: require('../../assets/scenes/night.mp4'), still: require('../../assets/scenes/night.jpg') },
} as const;

export type When = keyof typeof SCENES;

export function timeOfDay(h = new Date().getHours()): When {
  if (h >= 5 && h < 10) return 'dawn';
  if (h >= 10 && h < 17) return 'day';
  if (h >= 17 && h < 20) return 'dusk';
  return 'night';
}

function SceneView({ playing, dim }: { playing: boolean; dim: boolean }) {
  const [when] = useState(timeOfDay);
  const still = useReduceMotion();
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
      {/* soft vignette so white text always reads */}
      <LinearGradient colors={['rgba(8,10,18,0.55)', 'rgba(8,10,18,0.12)', 'rgba(8,10,18,0.18)', 'rgba(8,10,18,0.62)']} locations={[0, 0.32, 0.5, 1]} style={StyleSheet.absoluteFill} />
      {/* screens full of text: darker, so every line reads */}
      {dim ? <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(12,12,20,0.5)' }]} /> : null}
    </View>
  );
}

/** The scenery behind a screen inside the app's navigation. Plays only while that screen is in front. */
export function Scene({ dim = false }: { dim?: boolean }) {
  const focused = useIsFocused();
  return <SceneView playing={focused} dim={dim} />;
}

/** The scenery for overlays outside the navigation (welcome screens). Always plays. */
export function FreeScene({ dim = false }: { dim?: boolean }) {
  return <SceneView playing dim={dim} />;
}

/** Text and icon colors on the scene. */
export const OnScene = { text: '#FFFFFF', soft: 'rgba(255,255,255,0.92)', faint: 'rgba(255,255,255,0.72)' } as const;

/** A soft shadow under white text on the scene, so it reads even over the sun. */
export const sceneShadow = { textShadowColor: 'rgba(0,0,0,0.45)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 6 } as const;

/**
 * Frosted glass over the scene: real Liquid Glass on iOS 26, a see-through white elsewhere.
 * Reduce Transparency: a solid dark fill.
 */
export function Frost({ children, style, radius = 20 }: PropsWithChildren<{ style?: StyleProp<ViewStyle>; radius?: number }>) {
  const solid = useReduceTransparency();
  if (NATIVE_GLASS && !solid)
    return (
      <GlassView glassEffectStyle="regular" colorScheme="dark" tintColor="rgba(10,12,20,0.35)" style={[{ borderRadius: radius, overflow: 'hidden' }, style]}>
        {children}
      </GlassView>
    );
  return (
    <View
      style={[
        {
          borderRadius: radius,
          overflow: 'hidden',
          backgroundColor: solid ? 'rgba(30,32,40,0.92)' : 'rgba(14,16,26,0.46)',
          borderWidth: 1,
          borderColor: 'rgba(255,255,255,0.18)',
        },
        style,
      ]}>
      {children}
    </View>
  );
}

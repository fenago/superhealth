import { Image } from 'expo-image';
import { useState } from 'react';
import { View } from 'react-native';
import { GestureDetector, GestureHandlerRootView, usePanGesture, usePinchGesture, useSimultaneousGestures, useExclusiveGestures, useTapGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';

/**
 * A photo you can pinch to zoom (1x to 5x), drag when zoomed, and double-tap to zoom in or back out.
 * Same on iOS and Android (gesture handler + Reanimated, like the My Care map). Reduce Motion: zoom
 * jumps instead of easing.
 */
export function ZoomImage({ uri, label, onLoad, onError, testID }: { uri: string; label: string; onLoad?: () => void; onError?: () => void; testID?: string }) {
  const still = useReducedMotion();
  const [box, setBox] = useState({ w: 0, h: 0 });
  const s = useSharedValue(1);
  const s0 = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const W = useSharedValue(0);
  const H = useSharedValue(0);

  const clamp = () => {
    'worklet';
    const sc = Math.min(5, Math.max(1, s.get()));
    const mx = ((sc - 1) * W.get()) / 2;
    const my = ((sc - 1) * H.get()) / 2;
    const d = still ? 0 : 200;
    s.set(withTiming(sc, { duration: d }));
    x.set(withTiming(Math.min(mx, Math.max(-mx, x.get())), { duration: d }));
    y.set(withTiming(Math.min(my, Math.max(-my, y.get())), { duration: d }));
  };

  const pinch = usePinchGesture({
    onBegin: () => {
      'worklet';
      s0.set(s.get());
    },
    onUpdate: (e) => {
      'worklet';
      s.set(Math.min(6, Math.max(0.8, s0.get() * e.scale)));
    },
    onFinalize: () => {
      'worklet';
      clamp();
    },
  });
  const pan = usePanGesture({
    minDistance: 4,
    onUpdate: (e) => {
      'worklet';
      if (s.get() <= 1) return;
      x.set(x.get() + e.changeX);
      y.set(y.get() + e.changeY);
    },
    onFinalize: () => {
      'worklet';
      clamp();
    },
  });
  const doubleTap = useTapGesture({
    numberOfTaps: 2,
    onActivate: () => {
      'worklet';
      const d = still ? 0 : 220;
      const next = s.get() > 1.05 ? 1 : 2.5;
      s.set(withTiming(next, { duration: d }));
      if (next === 1) {
        x.set(withTiming(0, { duration: d }));
        y.set(withTiming(0, { duration: d }));
      }
    },
  });
  const both = useSimultaneousGestures(pinch, pan);
  const gesture = useExclusiveGestures(doubleTap, both);
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }, { translateY: y.get() }, { scale: s.get() }] }));

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <GestureDetector gesture={gesture}>
        <View
          style={{ flex: 1, overflow: 'hidden' }}
          onLayout={(e) => {
            const { width, height } = e.nativeEvent.layout;
            setBox({ w: width, h: height });
            W.set(width);
            H.set(height);
          }}>
          {box.w > 0 ? (
            <Animated.View style={[{ width: box.w, height: box.h }, style]}>
              <Image
                testID={testID}
                source={{ uri }}
                style={{ width: '100%', height: '100%' }}
                contentFit="contain"
                accessible
                accessibilityRole="image"
                accessibilityLabel={label}
                accessibilityIgnoresInvertColors
                onLoad={onLoad}
                onError={onError}
              />
            </Animated.View>
          ) : null}
        </View>
      </GestureDetector>
    </GestureHandlerRootView>
  );
}

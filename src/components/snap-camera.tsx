import { CameraView, useCameraPermissions } from 'expo-camera';
import { useRef, useState } from 'react';
import { Image, Linking, Platform, Text, View } from 'react-native';

import { pickPhoto, type Photo } from '@/components/ai-ui';
import { GlassButton } from '@/components/glass';
import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { announce, press } from '@/lib/haptics';

/**
 * A camera for the snap tools (vitals kit throat photo, skin timeline), on iPhone and Android.
 * - `torch`: start with the flashlight on (throat photo). The person can turn it off.
 * - `overlayUri`: the last photo of the same spot, shown see-through on top of the live view so the
 *   new photo lines up. The person can hide it.
 * - Always offers "Choose a photo" too, so it works on the web and when the camera is busy.
 * Photos are kept small (quality 0.5) with no location (exif off).
 */
export function SnapCamera({
  onPhoto,
  onCancel,
  overlayUri,
  torch: torchStart = false,
  hint,
  testID = 'snap-camera',
}: {
  onPhoto: (p: Photo) => void;
  onCancel?: () => void;
  overlayUri?: string | null;
  torch?: boolean;
  hint?: string;
  testID?: string;
}) {
  const c = useTheme();
  const t = useT();
  const [perm, requestPerm] = useCameraPermissions();
  const [torch, setTorch] = useState(torchStart);
  const [facing, setFacing] = useState<'back' | 'front'>('back');
  const [guide, setGuide] = useState(true);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const cam = useRef<CameraView>(null);

  const fromLibrary = async () => {
    const p = await pickPhoto('library');
    if (p) onPhoto(p);
  };

  const shoot = async () => {
    if (!cam.current || busy) return;
    press();
    setFailed(false);
    setBusy(true);
    try {
      const pic = await cam.current.takePictureAsync({ quality: 0.5, base64: true, exif: false });
      if (pic?.uri) {
        announce(t('vitals.camTaken'));
        onPhoto({ uri: pic.uri, base64: pic.base64 ?? undefined });
      }
    } catch {
      setFailed(true);
      announce(t('vitals.camFailed'));
    } finally {
      setBusy(false);
    }
  };

  const noCamera = Platform.OS === 'web';
  if (!noCamera && perm && !perm.granted) {
    return (
      <View testID={testID} style={{ gap: 10 }}>
        <Text style={{ color: c.text, fontSize: 16, lineHeight: 23 }}>{t('vitals.camNeed')}</Text>
        {perm.canAskAgain ? (
          <GlassButton title={t('vitals.camAllow')} icon="camera.fill" onPress={() => requestPerm()} />
        ) : (
          <GlassButton title={t('vitals.camSettings')} variant="glass" onPress={() => Linking.openSettings()} />
        )}
        <GlassButton title={t('vitals.camLibrary')} variant="glass" icon="photo.on.rectangle" onPress={fromLibrary} />
        {onCancel ? <GlassButton title={t('vitals.skip')} variant="glass" onPress={onCancel} /> : null}
      </View>
    );
  }

  return (
    <View testID={testID} style={{ gap: 10 }}>
      {noCamera ? null : (
        <View
          accessible
          accessibilityLabel={overlayUri && guide ? t('vitals.camViewGuideA11y') : t('vitals.camViewA11y')}
          style={{ height: 340, borderRadius: Radius.lg, overflow: 'hidden', backgroundColor: '#000' }}>
          <CameraView ref={cam} style={{ flex: 1 }} facing={facing} enableTorch={torch && facing === 'back'} onCameraReady={() => setReady(true)} />
          {overlayUri && guide ? (
            <Image
              source={{ uri: overlayUri }}
              resizeMode="cover"
              accessibilityIgnoresInvertColors
              style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, opacity: 0.35 }}
              pointerEvents="none"
            />
          ) : null}
        </View>
      )}
      {hint ? <Text style={{ color: c.text, fontSize: 15.5, lineHeight: 22 }}>{hint}</Text> : null}
      {failed ? <Text style={{ color: c.danger, fontSize: 15.5, lineHeight: 22 }}>{t('vitals.camFailed')}</Text> : null}
      {noCamera ? null : (
        <GlassButton testID={`${testID}-shoot`} title={t('vitals.camShoot')} icon="camera.fill" size="lg" loading={busy} disabled={!ready || busy} onPress={shoot} />
      )}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {noCamera ? null : (
          <GlassButton
            title={torch ? t('vitals.camLightOff') : t('vitals.camLightOn')}
            icon={torch ? 'flashlight.off.fill' : 'flashlight.on.fill'}
            variant="glass"
            disabled={facing === 'front'}
            onPress={() => setTorch((v) => !v)}
          />
        )}
        {noCamera ? null : <GlassButton title={t('vitals.camFlip')} icon="arrow.triangle.2.circlepath.camera" variant="glass" onPress={() => setFacing((f) => (f === 'back' ? 'front' : 'back'))} />}
        {overlayUri && !noCamera ? <GlassButton title={guide ? t('vitals.camGuideHide') : t('vitals.camGuideShow')} variant="glass" onPress={() => setGuide((g) => !g)} /> : null}
        <GlassButton title={t('vitals.camLibrary')} icon="photo.on.rectangle" variant="glass" onPress={fromLibrary} />
        {onCancel ? <GlassButton title={t('vitals.skip')} variant="glass" onPress={onCancel} /> : null}
      </View>
    </View>
  );
}

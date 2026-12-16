import { Alert } from 'react-native';

import type { MessageKey } from '@/i18n';

import type { PhotoChoice } from '@/lib/photo-guard';

export type { PhotoChoice };

/**
 * The plain sheet shown before a photo the phone could not check goes to the person's own cloud AI
 * key while sensitive results are kept from it (photo-privacy.ts 'ask'). iPhone and Android: a native
 * alert with at most three buttons. "Read on my phone only" is offered when Gemma is ready on the phone.
 * Tapping outside (Android) counts as Cancel: nothing is sent.
 */
export function askPhotoChoice(t: (k: MessageKey) => string, phoneReady: boolean): Promise<PhotoChoice> {
  return new Promise((resolve) => {
    const buttons: { text: string; style?: 'cancel' | 'default' | 'destructive'; onPress: () => void }[] = [
      { text: t('ai.photoCancel'), style: 'cancel', onPress: () => resolve('cancel') },
      ...(phoneReady ? [{ text: t('ai.photoPhoneOnly'), onPress: () => resolve('phone') }] : []),
      { text: t('ai.photoSend'), onPress: () => resolve('send') },
    ];
    Alert.alert(t('ai.photoAskTitle'), t(phoneReady ? 'ai.photoAskBody' : 'ai.photoAskBodyNoPhone'), buttons, {
      cancelable: true,
      onDismiss: () => resolve('cancel'),
    });
  });
}

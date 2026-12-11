import Constants, { ExecutionEnvironment } from 'expo-constants';
import { Platform } from 'react-native';

/**
 * Expo Go only bundles some native modules. Apple Health, on-device voice and Gemma need the full
 * (development or store) build, so screens check this and explain instead of crashing.
 */
export const inExpoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;
export const isIOS = Platform.OS === 'ios';
export const fullAppNote = 'This works in the full Super Health app (TestFlight or the App Store). It isn’t available in Expo Go.';

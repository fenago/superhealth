import AsyncStorage from '@react-native-async-storage/async-storage';

/** Blood pressure and sugar readings saved on this phone (from the meter reader), for trends and the doctor report. */
export type Reading = { t: number; kind: 'bp' | 'glucose'; sys?: number; dia?: number; pulse?: number; mgdl?: number; fasting?: boolean };
const KEY = 'hsl-readings';

export async function loadReadings(): Promise<Reading[]> {
  try {
    return JSON.parse((await AsyncStorage.getItem(KEY)) ?? '[]');
  } catch {
    return [];
  }
}

export async function addReading(r: Reading) {
  const all = [r, ...(await loadReadings())].slice(0, 500);
  await AsyncStorage.setItem(KEY, JSON.stringify(all));
  return all;
}

/** Plain-language category for a blood pressure reading (American Heart Association bands). */
export function bpBand(sys: number, dia: number) {
  if (sys >= 180 || dia >= 120) return { label: 'Very high: call your doctor now. If you have chest pain, trouble breathing, weakness or trouble speaking, call 911.', level: 3 };
  if (sys >= 140 || dia >= 90) return { label: 'High (stage 2)', level: 2 };
  if (sys >= 130 || dia >= 80) return { label: 'High (stage 1)', level: 1 };
  if (sys >= 120) return { label: 'Elevated', level: 1 };
  if (sys < 90 || dia < 60) return { label: 'Low. If you feel dizzy or faint, sit down and call your doctor.', level: 1 };
  return { label: 'Normal', level: 0 };
}

export function sugarBand(mgdl: number, fasting: boolean) {
  if (mgdl < 70) return { label: 'Low. Eat or drink 15 g of fast sugar (4 oz juice) and check again in 15 minutes.', level: 3 };
  if (mgdl >= 300) return { label: 'Very high: call your doctor today.', level: 3 };
  if (fasting) return mgdl >= 126 ? { label: 'High for fasting', level: 2 } : mgdl >= 100 ? { label: 'A little high for fasting', level: 1 } : { label: 'Normal fasting', level: 0 };
  return mgdl >= 200 ? { label: 'High', level: 2 } : mgdl >= 140 ? { label: 'A little high after eating', level: 1 } : { label: 'In range', level: 0 };
}

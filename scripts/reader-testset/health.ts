/**
 * Readings from the phone's health store (Apple Health / Health Connect), read by
 * src/lib/health-import.ts importHealthReadings. The bench gives it these samples in place of the
 * store and keeps what it would save. MADE UP readings. Times are local, like the store's.
 */
import type { HealthSample, HealthType } from '@/lib/health-types';
import type { Want } from './score';

export type HealthCase = { id: string; samples: Partial<Record<HealthType, HealthSample[]>>; want: Want[] };

let n = 0;
const at = (y: number, m: number, d: number, h: number) => new Date(y, m - 1, d, h, 0, 0);
const sample = (type: HealthType, when: Date, value: number, unit: string, value2?: number): HealthSample => ({ id: `s${++n}`, type, start: when, end: when, value, value2, unit });
const vital = (name: string, value: string, unit: string, date: string): Want => ({ kind: 'vital', name, fields: { value, unit, date } });

export const HEALTH_CASES: HealthCase[] = [
  {
    id: 'health: one of each kind, rounding',
    samples: {
      bloodPressure: [sample('bloodPressure', at(2026, 11, 20, 8), 128, 'mmHg', 82)],
      weight: [sample('weight', at(2026, 11, 20, 7), 172.46, 'lb')],
      glucose: [sample('glucose', at(2026, 11, 20, 7), 104.4, 'mg/dL')],
      restingHeartRate: [sample('restingHeartRate', at(2026, 11, 20, 6), 61.6, 'bpm')],
      oxygen: [sample('oxygen', at(2026, 11, 20, 6), 97.6, '%')],
    },
    want: [
      vital('Blood pressure', '128/82', 'mmHg', '2026-11-20'),
      vital('Weight', '172.5', 'lb', '2026-11-20'),
      vital('Blood sugar', '104', 'mg/dL', '2026-11-20'),
      vital('Resting heart rate', '62', 'bpm', '2026-11-20'),
      vital('Oxygen level', '98', '%', '2026-11-20'),
    ],
  },
  {
    id: 'health: every reading of a day kept, half a blood pressure dropped',
    samples: {
      // Newest first, as the store gives them.
      glucose: [sample('glucose', at(2026, 11, 22, 19), 142, 'mg/dL'), sample('glucose', at(2026, 11, 22, 7), 98, 'mg/dL'), sample('glucose', at(2026, 11, 21, 7), 101, 'mg/dL')],
      bloodPressure: [sample('bloodPressure', at(2026, 11, 22, 8), 131, 'mmHg'), sample('bloodPressure', at(2026, 11, 21, 8), 135, 'mmHg', 88)],
    },
    want: [vital('Blood sugar', '142', 'mg/dL', '2026-11-22'), vital('Blood sugar', '98', 'mg/dL', '2026-11-22'), vital('Blood sugar', '101', 'mg/dL', '2026-11-21'), vital('Blood pressure', '135/88', 'mmHg', '2026-11-21')],
  },
];

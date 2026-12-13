import { addressOf as address, careSources, nearbyCenters, nearbyHospitals, placesFence, searchPoint, telLink, type Point } from '@/lib/care-finder';
import { findTreatment, type TreatmentKind } from '@/lib/find-treatment';

/**
 * The AI's `find_care` tool (sensor-tools.ts): real places for "I have no insurance and need a doctor",
 * hospitals with Medicare stars, or mental health and drug or alcohol care. Every result carries its
 * source and date, plus a ready ```places visual, so the AI answers from real data and cites it.
 * Health centers and hospitals are searched on the phone; mental health care is a live
 * FindTreatment.gov lookup with only the rounded area and the kind of care.
 * Pure TypeScript, tested by scripts/build30-care-selftest.ts.
 */
export type CareNeed = 'doctor' | 'hospital' | 'mental_health' | 'addiction';
export const CARE_NEEDS: CareNeed[] = ['doctor', 'hospital', 'mental_health', 'addiction'];

export const CRISIS_988 =
  'If the person may hurt themselves or anyone else, or is in crisis: call or text 988 now (free, any time). In danger right now: call 911. Always say this first, before any list of places, and never instead of it.';

const near = (n?: number) => (n === undefined ? undefined : Math.round(n));

export async function findCare(args: { need?: unknown; zip?: unknown; sliding_only?: unknown }, located: Point | null): Promise<Record<string, unknown>> {
  const need: CareNeed = CARE_NEEDS.includes(String(args.need) as CareNeed) ? (String(args.need) as CareNeed) : 'doctor';
  const where = searchPoint(args.zip ? String(args.zip) : undefined, located);
  const crisis = need === 'mental_health' || need === 'addiction' ? { crisis: CRISIS_988 } : {};
  if ('error' in where) return { error: where.error, ...crisis };
  const approx = where.from === 'zip' ? 'Distances are from the center of the ZIP code, so they are about.' : 'Distances are from the person’s area (rounded to about 7 miles), so they are about.';

  if (need === 'doctor') {
    const list = nearbyCenters(where.at, { limit: 5 });
    const src = careSources().centers;
    const source = `HRSA health center list, updated ${src.asOf}`;
    if (!list.length) return { source, places: [], result: 'No HRSA health centers within 40 miles. Suggest a video visit and the Care nearby screen.' };
    return {
      source,
      sourceUrl: src.url,
      fees: 'Every HRSA health center must charge by income (a sliding fee scale), even with no insurance. Bring proof of income if you can.',
      hours: 'HRSA lists hours per week, not opening times. Tell the person to call for times.',
      approx,
      places: list.map((x) => ({ name: x.name, address: address(x), phone: x.phone, miles: near(x.miles), hoursPerWeek: x.hoursPerWeek, seasonal: x.seasonal || undefined, website: x.web })),
      visual: placesFence({
        title: 'Health centers near you',
        source: `HRSA, ${src.asOf}`,
        items: list.map((x) => ({ name: x.name, address: address(x), phone: telLink(x.phone) ? x.phone : undefined, miles: near(x.miles), note: 'Fees based on income' })),
      }),
      show: 'Paste the "visual" block into your answer exactly as given (translate only "title" and "note"), after one sentence that says what it shows. Cite the source and date.',
      screen: 'nearby',
    };
  }

  if (need === 'hospital') {
    const list = nearbyHospitals(where.at, { limit: 4 });
    const src = careSources().hospitals;
    const source = `Medicare Care Compare, updated ${src.asOf}`;
    if (!list.length) return { source, places: [], result: 'No hospitals with a Medicare listing within 40 miles.' };
    return {
      source,
      sourceUrl: src.url,
      stars: 'Overall star rating from Medicare, 1 to 5 (5 is best). Not every hospital has one. Medicare does not rate urgent care centers.',
      emergency: 'For an emergency, call 911. Do not drive yourself if you have chest pain, trouble breathing or stroke signs.',
      approx: 'Hospitals are placed at their ZIP code center, so distances are rough.',
      places: list.map((x) => ({ name: x.name, address: address(x), phone: x.phone, miles: near(x.miles), stars: x.stars ?? 'no rating', emergencyRoom: x.er })),
      visual: placesFence({
        title: 'Hospitals near you',
        source: `Medicare Care Compare, ${src.asOf}`,
        items: list.map((x) => ({ name: x.name, address: address(x), phone: x.phone, miles: near(x.miles), stars: x.stars, note: x.er ? 'Emergency room' : undefined })),
      }),
      show: 'Paste the "visual" block into your answer exactly as given (translate only "title" and "note"), after one sentence that says what it shows. Cite the source and date.',
      screen: 'nearby',
    };
  }

  const kind: TreatmentKind = need === 'addiction' ? 'sa' : 'mh';
  const sliding = args.sliding_only === true || args.sliding_only === 'true';
  try {
    const r = await findTreatment(where.at, kind, { sliding, limit: 5 });
    const source = `${r.source}, checked ${r.checked}`;
    return {
      ...crisis,
      source,
      sourceUrl: r.url,
      filter: sliding ? 'Only places with a sliding fee scale (by income).' : 'All places; many take Medicaid or self-pay.',
      approx,
      places: r.places.map((x) => ({ name: x.name, address: x.street ? address(x) : undefined, phone: x.phone, miles: near(x.miles), setting: x.setting, spanish: x.spanish || undefined })),
      visual: r.places.length
        ? placesFence({
            title: kind === 'sa' ? 'Drug and alcohol care near you' : 'Mental health care near you',
            source: `FindTreatment.gov, ${r.checked}`,
            items: r.places.map((x) => ({ name: x.name, address: x.street ? address(x) : undefined, phone: x.phone, miles: near(x.miles), note: x.setting })),
          })
        : undefined,
      show: 'Say the 988 line first, in words. Then paste the "visual" block exactly as given (translate only "title" and "note").',
      result: r.places.length ? undefined : 'No places found nearby. Offer 988 and suggest trying without the sliding-fee filter or a nearby ZIP code.',
      screen: 'nearby',
    };
  } catch (e: any) {
    return { ...crisis, error: `Could not reach FindTreatment.gov (${e?.message ?? 'network'}). Offer 988 and the website findtreatment.gov.` };
  }
}

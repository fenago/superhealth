import { Linking, Platform } from 'react-native';

/**
 * Map links that open the phone's own maps app: Apple Maps (maps:) on iPhone, the person's default
 * maps app (geo:, usually Google Maps) on Android. If that can't open, the web map is the fallback.
 */
type At = { latitude: number; longitude: number };

/** The native maps link for a search (and an optional spot to search near). */
export function mapsLink(q: string, at?: At | null): string {
  const e = encodeURIComponent(q);
  if (Platform.OS === 'android') return at ? `geo:${at.latitude},${at.longitude}?q=${e}` : `geo:0,0?q=${e}`;
  return at ? `maps:?q=${e}&sll=${at.latitude},${at.longitude}` : `maps:?q=${e}`;
}

/** The same search on the web (Google Maps on Android, Apple Maps elsewhere). */
export function mapsWebLink(q: string, at?: At | null): string {
  const e = encodeURIComponent(q);
  if (Platform.OS === 'android') return `https://www.google.com/maps/search/?api=1&query=${e}${at ? `&center=${at.latitude},${at.longitude}` : ''}`;
  return at ? `https://maps.apple.com/?q=${e}&sll=${at.latitude},${at.longitude}` : `https://maps.apple.com/?q=${e}`;
}

/** Open a search in the phone's maps app, falling back to the web map. */
export function openMaps(q: string, at?: At | null): Promise<void> {
  return Linking.openURL(mapsLink(q, at)).catch(() => Linking.openURL(mapsWebLink(q, at)).catch(() => {}));
}

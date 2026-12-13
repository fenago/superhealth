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

/**
 * Directions to an address in the phone's maps app (it routes from where the person is, on the phone).
 * Only the place's own address goes in the link.
 */
export function openDirections(address: string): Promise<void> {
  const e = encodeURIComponent(address);
  const app = Platform.OS === 'android' ? `google.navigation:q=${e}` : `maps:?daddr=${e}`;
  const web = Platform.OS === 'android' ? `https://www.google.com/maps/dir/?api=1&destination=${e}` : `https://maps.apple.com/?daddr=${e}`;
  return Linking.openURL(app).catch(() => Linking.openURL(web).catch(() => {}));
}

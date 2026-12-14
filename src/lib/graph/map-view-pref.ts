import AsyncStorage from '@/lib/store';
import { useSyncExternalStore } from 'react';

import { MAP_VIEWS, type MapView } from '@/lib/graph/map-layout';

/** The drawing the person picked on My Care (web, layered or groups), kept between visits. Web by default. */
const KEY = 'hsl-map-view';
let view: MapView = 'web';
const subs = new Set<() => void>();
const emit = () => subs.forEach((s) => s());

AsyncStorage.getItem(KEY)
  .then((v) => {
    if (v && (MAP_VIEWS as string[]).includes(v)) {
      view = v as MapView;
      emit();
    }
  })
  .catch(() => {});

export async function setMapView(v: MapView) {
  view = v;
  emit();
  await AsyncStorage.setItem(KEY, v).catch(() => {});
}

const get = () => view;
export function useMapView() {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => {
        subs.delete(cb);
      };
    },
    get,
    get,
  );
}

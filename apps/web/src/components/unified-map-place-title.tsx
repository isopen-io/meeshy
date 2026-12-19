import '@/styles/unified-map.css';
import { memo, useEffect, useRef, useState, type CSSProperties } from 'react';
import { useStore } from 'zustand/react';

import type { PlaceTitle } from '@/lib/map/place-title';
import { createPlaceTitler, type PlaceNamer, type PlaceTitler } from '@/lib/map/place-titler';
import type { GeoPoint } from '@/lib/map/slippy';
import { PLACE_TITLE_FADE_MS } from '@/lib/map/unified-map-chrome-law';

export function useMapPlaceTitle({ namer, center, radiusKm }: { readonly namer: PlaceNamer; readonly center: GeoPoint; readonly radiusKm: number }): PlaceTitle | null {
  const latest = useRef(namer);
  latest.current = namer;
  const [titler] = useState<PlaceTitler>(() => createPlaceTitler({ namer: (at, signal) => latest.current(at, signal) }));
  useEffect(() => () => titler.close(), [titler]);
  useEffect(() => {
    titler.frame({ center: { latitude: center.latitude, longitude: center.longitude }, radiusKm });
  }, [titler, center.latitude, center.longitude, radiusKm]);
  return useStore(titler.store, (state) => state.title);
}

export const UnifiedMapPlaceTitle = memo(function UnifiedMapPlaceTitle({ title }: { readonly title: PlaceTitle | null }) {
  if (title === null) return null;
  const style: CSSProperties & Record<'--map-title-chars' | '--map-title-fade', string> = { '--map-title-chars': String(Math.max(title.text.length, 1)), '--map-title-fade': `${PLACE_TITLE_FADE_MS}ms` };
  return (
    <p role="heading" aria-level={2} data-unified-map-place-title={title.level} className="map-place-title" style={style}>
      <span key={title.text} className="map-place-title__text">
        {title.text}
      </span>
    </p>
  );
});

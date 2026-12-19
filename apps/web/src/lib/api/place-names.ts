import type { PlaceParts } from '@/lib/map/place-title';
import type { GeoPoint } from '@/lib/map/slippy';

import type { DataSource } from './config';
import type { HttpTransport } from './http';

export type PlaceNamesDeps = { readonly source: DataSource; readonly transport: HttpTransport };

export async function loadPlaceParts(deps: PlaceNamesDeps, center: GeoPoint): Promise<PlaceParts | null> {
  if (__FIXTURES__ && deps.source === 'fixtures') {
    const { fixturePlaceParts } = await import('./fixtures-place-names');
    return fixturePlaceParts(center);
  }
  return null;
}

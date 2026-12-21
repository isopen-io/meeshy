import { createStore, type StoreApi } from 'zustand/vanilla';

import { placeCacheKey, placeLevelOf, resolvePlaceTitle, type PlaceParts, type PlaceTitle } from './place-title';
import type { MapPublication } from './publications';
import type { GeoPoint } from './slippy';

export type PlaceNamer = (center: GeoPoint, signal: AbortSignal) => Promise<PlaceParts | null>;

export type PlaceFrame = { readonly center: GeoPoint; readonly radiusKm: number };

export type PlaceTitleSchedule = { readonly set: (run: () => void, ms: number) => number; readonly clear: (handle: number) => void };

export type PlaceTitler = {
  readonly store: StoreApi<{ readonly title: PlaceTitle | null }>;
  readonly frame: (frame: PlaceFrame) => void;
  readonly close: () => void;
};

export const PLACE_TITLE_CALM_MS = 400;
export const PLACE_TITLE_CACHE_CAPACITY = 120;

const BROWSER_SCHEDULE: PlaceTitleSchedule = { set: (run, ms) => Number(setTimeout(run, ms)), clear: (handle) => clearTimeout(handle) };

const sameTitle = (a: PlaceTitle | null, b: PlaceTitle | null): boolean => a?.level === b?.level && a?.text === b?.text;

export function createPlaceTitler({ namer, schedule = BROWSER_SCHEDULE, calmMs = PLACE_TITLE_CALM_MS, capacity = PLACE_TITLE_CACHE_CAPACITY }: { readonly namer: PlaceNamer; readonly schedule?: PlaceTitleSchedule; readonly calmMs?: number; readonly capacity?: number }): PlaceTitler {
  const store = createStore<{ readonly title: PlaceTitle | null }>(() => ({ title: null }));
  const known = new Map<string, PlaceParts>();
  const pending: { timer: number | null; request: AbortController | null; turn: number; closed: boolean } = { timer: null, request: null, turn: 0, closed: false };

  const publish = (radiusKm: number, parts: PlaceParts): boolean => {
    const title = resolvePlaceTitle({ radiusKm, parts });
    if (title === null) return false;
    if (!sameTitle(store.getState().title, title)) store.setState({ title });
    return true;
  };

  const remember = (key: string, parts: PlaceParts): void => {
    known.delete(key);
    known.set(key, parts);
    [...known.keys()].slice(0, Math.max(known.size - capacity, 0)).forEach((oldest) => known.delete(oldest));
  };

  const cancel = (): void => {
    if (pending.timer !== null) schedule.clear(pending.timer);
    pending.timer = null;
    pending.request?.abort();
    pending.request = null;
    pending.turn += 1;
  };

  const ask = (frame: PlaceFrame, key: string, turn: number): void => {
    const request = new AbortController();
    pending.request = request;
    namer(frame.center, request.signal).then(
      (parts) => {
        if (pending.closed || pending.turn !== turn || parts === null) return;
        if (publish(frame.radiusKm, parts)) remember(key, parts);
      },
      () => undefined,
    );
  };

  return {
    store,
    frame: (frame) => {
      if (pending.closed) return;
      cancel();
      const key = placeCacheKey(frame.center, placeLevelOf(frame.radiusKm));
      const parts = known.get(key);
      if (parts !== undefined) {
        publish(frame.radiusKm, parts);
        return;
      }
      const turn = pending.turn;
      pending.timer = schedule.set(() => {
        pending.timer = null;
        ask(frame, key, turn);
      }, calmMs);
    },
    close: () => {
      cancel();
      pending.closed = true;
    },
  };
}

const KM_PER_DEGREE = 111.32;

const kmBetween = (a: GeoPoint, b: GeoPoint): number =>
  Math.hypot((a.latitude - b.latitude) * KM_PER_DEGREE, (a.longitude - b.longitude) * KM_PER_DEGREE * Math.cos((a.latitude * Math.PI) / 180));

export function partsFromPublications({ publications, center, radiusKm }: { readonly publications: readonly Pick<MapPublication, 'originCity' | 'geoSource' | 'point'>[]; readonly center: GeoPoint; readonly radiusKm: number }): PlaceParts | null {
  const nearest = publications
    .flatMap((publication) => {
      const city = publication.originCity?.trim() ?? '';
      const km = kmBetween(center, publication.point);
      return publication.geoSource !== 'ORIGIN' || city === '' || km > radiusKm ? [] : [{ city, km }];
    })
    .reduce<{ readonly city: string; readonly km: number } | null>((best, candidate) => (best === null || candidate.km < best.km ? candidate : best), null);
  return nearest === null ? null : { city: nearest.city };
}

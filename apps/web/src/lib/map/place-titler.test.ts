import { describe, expect, test } from 'bun:test';

import type { PlaceParts } from './place-title';
import { createPlaceTitler, PLACE_TITLE_CACHE_CAPACITY, PLACE_TITLE_CALM_MS, partsFromPublications, type PlaceNamer } from './place-titler';

const PARIS = { latitude: 48.8566, longitude: 2.3522 };
const LYON = { latitude: 45.764, longitude: 4.8357 };

function clock() {
  const timers: { id: number; at: number; run: () => void }[] = [];
  const state = { now: 0, next: 1 };
  return {
    schedule: { set: (run: () => void, ms: number) => {
      const id = state.next++;
      timers.push({ id, at: state.now + ms, run });
      return id;
    }, clear: (id: number) => {
      const index = timers.findIndex((timer) => timer.id === id);
      if (index >= 0) timers.splice(index, 1);
    } },
    advance: async (ms: number) => {
      state.now += ms;
      const due = timers.filter((timer) => timer.at <= state.now);
      due.forEach((timer) => timers.splice(timers.indexOf(timer), 1));
      due.forEach((timer) => timer.run());
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    },
  };
}

const namerOf = (byCity: (center: { latitude: number }) => PlaceParts | null) => {
  const calls: { latitude: number; signal: AbortSignal }[] = [];
  const namer: PlaceNamer = async (center, signal) => {
    calls.push({ latitude: center.latitude, signal });
    return byCity(center);
  };
  return { namer, calls };
};

const france = (center: { latitude: number }): PlaceParts => (center.latitude > 47 ? { country: 'France', city: 'Paris', district: 'Le Marais' } : { country: 'France', city: 'Lyon' });

describe('le titreur de lieu : calme, annulation, mémoire, dernier titre gardé (#24074)', () => {
  test('rien ne part avant 400 ms de calme, puis le titre du grain se publie', async () => {
    const time = clock();
    const { namer, calls } = namerOf(france);
    const titler = createPlaceTitler({ namer, schedule: time.schedule });
    titler.frame({ center: PARIS, radiusKm: 12 });
    expect(PLACE_TITLE_CALM_MS).toBe(400);
    await time.advance(399);
    expect(calls).toHaveLength(0);
    expect(titler.store.getState().title).toBeNull();
    await time.advance(1);
    expect(calls).toHaveLength(1);
    expect(titler.store.getState().title).toEqual({ level: 'city', text: 'Paris' });
  });

  test('un cadre plus récent annule l’attente du précédent', async () => {
    const time = clock();
    const { namer, calls } = namerOf(france);
    const titler = createPlaceTitler({ namer, schedule: time.schedule });
    titler.frame({ center: PARIS, radiusKm: 12 });
    await time.advance(300);
    titler.frame({ center: LYON, radiusKm: 12 });
    await time.advance(400);
    expect(calls.map((call) => call.latitude)).toEqual([LYON.latitude]);
    expect(titler.store.getState().title?.text).toBe('Lyon');
  });

  test('une réponse en retard ne se publie pas, et sa requête est annulée', async () => {
    const time = clock();
    const pending: { resolve: (parts: PlaceParts) => void; signal: AbortSignal }[] = [];
    const namer: PlaceNamer = (_center, signal) => new Promise((resolve) => pending.push({ resolve, signal }));
    const titler = createPlaceTitler({ namer, schedule: time.schedule });
    titler.frame({ center: PARIS, radiusKm: 12 });
    await time.advance(400);
    titler.frame({ center: LYON, radiusKm: 12 });
    expect(pending[0]?.signal.aborted).toBe(true);
    await time.advance(400);
    pending[1]?.resolve({ city: 'Lyon' });
    await time.advance(0);
    pending[0]?.resolve({ city: 'Paris' });
    await time.advance(0);
    expect(titler.store.getState().title?.text).toBe('Lyon');
  });

  test('un centre resté dans sa maille ne redemande rien, et un grain déjà connu se publie sans attendre', async () => {
    const time = clock();
    const { namer, calls } = namerOf(france);
    const titler = createPlaceTitler({ namer, schedule: time.schedule });
    titler.frame({ center: PARIS, radiusKm: 12 });
    await time.advance(400);
    titler.frame({ center: LYON, radiusKm: 12 });
    await time.advance(400);
    titler.frame({ center: { latitude: 48.86, longitude: 2.36 }, radiusKm: 12 });
    expect(titler.store.getState().title?.text).toBe('Paris');
    await time.advance(400);
    expect(calls).toHaveLength(2);
  });

  test('en échec ou sans nom, le dernier titre reste', async () => {
    const time = clock();
    const state = { fail: false };
    const namer: PlaceNamer = async (center) => {
      if (state.fail) throw new Error('hors ligne');
      return center.latitude > 47 ? { city: 'Paris' } : null;
    };
    const titler = createPlaceTitler({ namer, schedule: time.schedule });
    titler.frame({ center: PARIS, radiusKm: 12 });
    await time.advance(400);
    titler.frame({ center: LYON, radiusKm: 12 });
    await time.advance(400);
    expect(titler.store.getState().title?.text).toBe('Paris');
    state.fail = true;
    titler.frame({ center: { latitude: 50, longitude: 3 }, radiusKm: 12 });
    await time.advance(400);
    expect(titler.store.getState().title?.text).toBe('Paris');
  });

  test('la mémoire est bornée à 120 mailles : la plus ancienne est redemandée', async () => {
    const time = clock();
    const { namer, calls } = namerOf((center) => ({ city: `Ville ${center.latitude}` }));
    const titler = createPlaceTitler({ namer, schedule: time.schedule });
    expect(PLACE_TITLE_CACHE_CAPACITY).toBe(120);
    for (let index = 0; index <= PLACE_TITLE_CACHE_CAPACITY; index += 1) {
      titler.frame({ center: { latitude: index * 0.1, longitude: 0 }, radiusKm: 12 });
      await time.advance(400);
    }
    titler.frame({ center: { latitude: 12, longitude: 0 }, radiusKm: 12 });
    await time.advance(400);
    expect(calls).toHaveLength(PLACE_TITLE_CACHE_CAPACITY + 1);
    titler.frame({ center: { latitude: 0, longitude: 0 }, radiusKm: 12 });
    await time.advance(400);
    expect(calls).toHaveLength(PLACE_TITLE_CACHE_CAPACITY + 2);
  });

  test('fermé, il ne publie plus rien', async () => {
    const time = clock();
    const { namer } = namerOf(france);
    const titler = createPlaceTitler({ namer, schedule: time.schedule });
    titler.frame({ center: PARIS, radiusKm: 12 });
    titler.close();
    await time.advance(400);
    expect(titler.store.getState().title).toBeNull();
  });
});

describe('ce que la carte sait déjà nommer sans géocodage : la ville d’origine des publications du cadre', () => {
  const origin = (originCity: string | null, latitude: number, geoSource: 'ORIGIN' | 'PLACE' = 'ORIGIN') => ({ originCity, geoSource, point: { latitude, longitude: 2.35 } });

  test('la ville de la publication d’origine la plus proche du centre, dans le cadre', () => {
    expect(partsFromPublications({ publications: [origin('Versailles', 48.8), origin('Paris', 48.86)], center: PARIS, radiusKm: 12 })).toEqual({ city: 'Paris' });
  });

  test('hors du cadre, sans ville, ou posée sur un lieu choisi : rien', () => {
    expect(partsFromPublications({ publications: [origin('Lyon', 45.76)], center: PARIS, radiusKm: 12 })).toBeNull();
    expect(partsFromPublications({ publications: [origin(null, 48.86)], center: PARIS, radiusKm: 12 })).toBeNull();
    expect(partsFromPublications({ publications: [origin('Lille', 48.86, 'PLACE')], center: PARIS, radiusKm: 12 })).toBeNull();
  });
});

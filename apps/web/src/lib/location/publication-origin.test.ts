import { describe, expect, test } from 'bun:test';

import { publicationOrigin, roundToCityGrid, type PublicationOriginDeps } from './publication-origin';

/**
 * LA VILLE D'ORIGINE D'UNE PUBLICATION (spec 2026-12-06 § 1) — arrondie à 0,1° avant de partir, jointe seulement avec
 * l'autorisation DÉJÀ accordée et le réglage actif, et jamais au prix d'un retard.
 */

type Options = { readonly state?: string; readonly coords?: { readonly latitude: number; readonly longitude: number } | 'error' | 'never'; readonly allowed?: boolean; readonly timeoutMs?: number };

function deps({ state = 'granted', coords = { latitude: 48.8973, longitude: 2.2531 }, allowed = true, timeoutMs }: Options = {}) {
  const asked: PositionOptions[] = [];
  const queried: string[] = [];
  const value: PublicationOriginDeps = {
    permissions: {
      query: async ({ name }) => {
        queried.push(name);
        return { state };
      },
    },
    geolocation: {
      getCurrentPosition: (success, failure, options) => {
        asked.push(options ?? {});
        if (coords === 'never') return;
        if (coords === 'error') return failure?.({ code: 2, message: 'indisponible' } as GeolocationPositionError);
        success({ coords: { ...coords, accuracy: 30 }, timestamp: Date.now() } as unknown as GeolocationPosition);
      },
    },
    cityAllowed: () => allowed,
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  };
  return { value, asked, queried };
}

describe('la grille CITY', () => {
  test('0,1° au plus proche', () => {
    expect(roundToCityGrid(48.8973)).toBe(48.9);
    expect(roundToCityGrid(2.2531)).toBe(2.3);
    expect(roundToCityGrid(2.25)).toBe(2.3);
    expect(roundToCityGrid(-73.9851)).toBe(-74);
  });
});

describe('ce qui part avec une publication', () => {
  test('autorisation accordée, réglage actif : la position ARRONDIE, sans haute précision, une position récente acceptée', async () => {
    const { value, asked, queried } = deps();
    expect(await publicationOrigin(value)).toEqual({ originPosition: { latitude: 48.9, longitude: 2.3 } });
    expect(queried).toEqual(['geolocation']);
    expect(asked[0]).toMatchObject({ enableHighAccuracy: false, maximumAge: 600_000, timeout: 1_500 });
  });

  test('autorisation non accordée (à demander ou refusée) : rien, et aucune demande de position', async () => {
    for (const state of ['prompt', 'denied']) {
      const { value, asked } = deps({ state });
      expect(await publicationOrigin(value)).toEqual({});
      expect(asked).toHaveLength(0);
    }
  });

  test('réglage coupé : rien, sans même interroger l’autorisation', async () => {
    const { value, queried } = deps({ allowed: false });
    expect(await publicationOrigin(value)).toEqual({});
    expect(queried).toHaveLength(0);
  });

  test('la position échoue : la publication part sans ville', async () => {
    expect(await publicationOrigin(deps({ coords: 'error' }).value)).toEqual({});
  });

  test('la position tarde : passé le délai, la publication part sans ville', async () => {
    const started = Date.now();
    expect(await publicationOrigin(deps({ coords: 'never', timeoutMs: 30 }).value)).toEqual({});
    expect(Date.now() - started).toBeLessThan(500);
  });

  test('un navigateur sans Permissions API ni géolocalisation : rien', async () => {
    expect(await publicationOrigin({ permissions: undefined, geolocation: undefined, cityAllowed: () => true })).toEqual({});
  });

  test('l’autorisation qui lève : rien, jamais une exception', async () => {
    expect(await publicationOrigin({ ...deps().value, permissions: { query: () => Promise.reject(new TypeError('nom inconnu')) } })).toEqual({});
  });
});

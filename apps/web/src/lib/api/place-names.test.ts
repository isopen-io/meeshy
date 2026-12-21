import { describe, expect, test } from 'bun:test';

import type { HttpTransport } from './http';
import { loadPlaceParts } from './place-names';

const never = new Proxy({}, { get: () => () => { throw new Error('aucune requête attendue'); } }) as HttpTransport;

describe('le port des noms de lieu (#24074)', () => {
  test('en fixtures, Paris se nomme à tous les grains', async () => {
    const parts = await loadPlaceParts({ source: 'fixtures', transport: never }, { latitude: 48.8566, longitude: 2.3522 });
    expect(parts).toEqual({ country: 'France', region: 'Île-de-France', city: 'Paris', district: 'Le Marais', landmark: 'Hôtel de Ville' });
  });

  test('en fixtures, loin de tout, l’étendue d’eau', async () => {
    expect(await loadPlaceParts({ source: 'fixtures', transport: never }, { latitude: 30, longitude: -40 })).toEqual({ water: 'Océan Atlantique' });
  });

  test('contre la passerelle, aucune route ne nomme un lieu : rien n’est demandé, rien n’est inventé', async () => {
    expect(await loadPlaceParts({ source: 'gateway', transport: never }, { latitude: 48.8566, longitude: 2.3522 })).toBeNull();
  });
});

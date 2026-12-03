import { beforeAll, describe, expect, test } from 'bun:test';

import { SUPPORTED_INTERFACE_LANGUAGES } from '@/lib/inline-interface-language-bootstrap.js';
import { loadDistanceCatalog } from '@/lib/i18n-distance-catalog';

import { bloodDistanceSpoken, bloodDistanceText, distanceFigure } from './distance-view';

/**
 * CE QUE LA DISTANCE D'UN SANG DIT (#18752, PRX-01) — la règle, la même sur les trois clients : « tout près » sans
 * chiffre (`near`), des mètres entiers (`meters`), des kilomètres au dixième sous 10 km et entiers au-delà (`km`), au
 * format de nombre et dans les unités de la LOCALE du lecteur. Les mètres sont DÉJÀ arrondis par le serveur.
 */

const plain = (text: string): string => text.replace(/[  ]/g, ' ');

beforeAll(async () => {
  await Promise.all(SUPPORTED_INTERFACE_LANGUAGES.map((language) => loadDistanceCatalog(language)));
});

describe('distanceFigure', () => {
  test('les kilomètres au dixième sous 10 km, virgule décimale en français, point en anglais', () => {
    expect(plain(distanceFigure({ meters: 3200, bucket: 'km' }, 'fr', 'short') ?? '')).toBe('3,2 km');
    expect(plain(distanceFigure({ meters: 3200, bucket: 'km' }, 'en', 'short') ?? '')).toBe('3.2 km');
  });

  test('un kilomètre rond ne porte pas de « ,0 »', () => {
    expect(plain(distanceFigure({ meters: 2000, bucket: 'km' }, 'fr', 'short') ?? '')).toBe('2 km');
  });

  test('au-delà de 10 km, des kilomètres entiers', () => {
    expect(plain(distanceFigure({ meters: 12_000, bucket: 'km' }, 'fr', 'short') ?? '')).toBe('12 km');
    expect(plain(distanceFigure({ meters: 10_400, bucket: 'km' }, 'fr', 'short') ?? '')).toBe('10 km');
  });

  test('les mètres, entiers', () => {
    expect(plain(distanceFigure({ meters: 400, bucket: 'meters' }, 'fr', 'short') ?? '')).toBe('400 m');
  });

  test('la forme longue nomme l’unité, pour un lecteur d’écran', () => {
    expect(plain(distanceFigure({ meters: 3200, bucket: 'km' }, 'fr', 'long') ?? '')).toBe('3,2 kilomètres');
    expect(plain(distanceFigure({ meters: 400, bucket: 'meters' }, 'en', 'long') ?? '')).toBe('400 meters');
  });

  test('« tout près » n’a pas de chiffre', () => {
    expect(distanceFigure({ meters: 0, bucket: 'near' }, 'fr', 'short')).toBeNull();
  });
});

describe('bloodDistanceText', () => {
  test('« à 3,2 km », « à 400 m », « tout près »', () => {
    expect(plain(bloodDistanceText({ meters: 3200, bucket: 'km' }, 'fr'))).toBe('à 3,2 km');
    expect(plain(bloodDistanceText({ meters: 400, bucket: 'meters' }, 'fr'))).toBe('à 400 m');
    expect(bloodDistanceText({ meters: 0, bucket: 'near' }, 'fr')).toBe('tout près');
  });

  test('en anglais : « 3.2 km away »', () => {
    expect(plain(bloodDistanceText({ meters: 3200, bucket: 'km' }, 'en'))).toBe('3.2 km away');
  });

  test('chaque langue porte le chiffre localisé', () => {
    for (const language of SUPPORTED_INTERFACE_LANGUAGES) {
      expect({ language, hasFigure: /3[.,٫]2|٣٫٢/.test(bloodDistanceText({ meters: 3200, bucket: 'km' }, language)) }).toEqual({ language, hasFigure: true });
    }
  });
});

describe('bloodDistanceSpoken', () => {
  test('« Awa est à 3,2 kilomètres », l’unité en toutes lettres', () => {
    expect(plain(bloodDistanceSpoken('Awa', { meters: 3200, bucket: 'km' }, 'fr'))).toBe('Awa est à 3,2 kilomètres');
    expect(plain(bloodDistanceSpoken('Awa', { meters: 400, bucket: 'meters' }, 'fr'))).toBe('Awa est à 400 mètres');
  });

  test('« Awa est tout près »', () => {
    expect(bloodDistanceSpoken('Awa', { meters: 0, bucket: 'near' }, 'fr')).toBe('Awa est tout près');
    expect(bloodDistanceSpoken('Awa', { meters: 0, bucket: 'near' }, 'en')).toBe('Awa is nearby');
  });
});

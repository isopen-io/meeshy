import { describe, expect, test } from 'bun:test';

import { lastKnownStamp, spokenPin } from './unified-map-pins';

/**
 * L'ÂGE D'UNE ÉPINGLE HORS LIGNE (#22712, miroir de `LocationMapPinsLayer.lastKnownStamp(of:isOffline:now:)` et
 * `spoken(_:freshness:stamp:)` d'iOS, seuils de `ProfileWhereStamp`) : hors ligne, chaque épingle servie n'est plus que
 * la dernière position connue, et elle dit depuis quand ; en ligne, elle ne dit rien de plus.
 */

const NOW = Date.parse('2026-12-07T12:00:00Z');
const ago = (ms: number): string => new Date(NOW - ms).toISOString();

describe('l’âge de la dernière position connue', () => {
  test('hors ligne : « à l’instant » sous la minute, « il y a N min » sous l’heure, puis l’heure', () => {
    expect(lastKnownStamp({ offline: true, updatedAt: ago(20_000), now: NOW })).toEqual({ kind: 'just-now' });
    expect(lastKnownStamp({ offline: true, updatedAt: ago(12 * 60_000 + 5_000), now: NOW })).toEqual({ kind: 'minutes', minutes: 12 });
    expect(lastKnownStamp({ offline: true, updatedAt: ago(3 * 3_600_000), now: NOW })).toEqual({ kind: 'at', at: NOW - 3 * 3_600_000 });
  });

  test('en ligne, aucune étiquette : la position est vivante', () => {
    expect(lastKnownStamp({ offline: false, updatedAt: ago(12 * 60_000), now: NOW })).toBeNull();
  });

  test('un instant illisible ne se dit pas', () => {
    expect(lastKnownStamp({ offline: true, updatedAt: 'jamais', now: NOW })).toBeNull();
  });
});

describe('ce que le lecteur d’écran dit d’une épingle', () => {
  test('en ligne : son nom, rien de plus', () => {
    expect(spokenPin({ label: 'Léo', lastKnown: null, stamp: null })).toBe('Léo');
  });

  test('hors ligne : son nom, « dernière position connue » et son âge', () => {
    expect(spokenPin({ label: 'Léo', lastKnown: 'dernière position connue', stamp: 'il y a 12 min' })).toBe('Léo, dernière position connue · il y a 12 min');
  });

  test('hors ligne sans âge lisible : son nom et « dernière position connue »', () => {
    expect(spokenPin({ label: 'Léo', lastKnown: 'dernière position connue', stamp: null })).toBe('Léo, dernière position connue');
  });
});

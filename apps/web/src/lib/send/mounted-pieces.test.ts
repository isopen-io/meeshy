import { describe, expect, test } from 'bun:test';

import { createMountedPieces } from './mounted-pieces';

describe('les pièces déjà montées d’un envoi interrompu (#25141)', () => {
  test('un réessai retrouve l’identifiant serveur de la pièce déjà téléversée', () => {
    const mounted = createMountedPieces({ now: () => 1_000 });
    mounted.remember('pending-1', 'att-1');
    expect(mounted.recall('pending-1')).toBe('att-1');
    expect(mounted.recall('pending-2')).toBeUndefined();
  });

  test('passé le délai, l’identifiant s’oublie : la passerelle balaie les orphelines', () => {
    let clock = 0;
    const mounted = createMountedPieces({ now: () => clock, ttlMs: 60_000 });
    mounted.remember('pending-1', 'att-1');
    clock = 60_001;
    expect(mounted.recall('pending-1')).toBeUndefined();
  });

  test('forget retire les pièces nommées', () => {
    const mounted = createMountedPieces({ now: () => 0 });
    mounted.remember('a', '1');
    mounted.remember('b', '2');
    mounted.forget(['a']);
    expect(mounted.recall('a')).toBeUndefined();
    expect(mounted.recall('b')).toBe('2');
  });
});

import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import type { DraftPiecesStore } from '@/lib/send/draft-pieces';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

/**
 * LES PIÈCES DU BROUILLON PARTENT AVEC LE COMPTE (#24425) — la déconnexion et
 * « retirer ce compte » passent par la même purge locale (`forgetAccountLocally`) :
 * les fichiers en attente de ses brouillons quittent la base des envois, sous
 * SA portée et sous aucune autre.
 */

beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
});

afterAll(async () => {
  await releaseHappyDomIfRegistered();
});

describe('le compte qui quitte l’appareil emporte les pièces de ses brouillons (#24425)', () => {
  test('retirer Ada efface les pièces rangées sous `u_<Ada>`, et seulement elles', async () => {
    const { draftPieces } = await import('@/lib/send/draft-pieces-instance');
    /* Remplacement DIRECT, rendu en sortie : le shim de `bun:test` ne déclare pas `spyOn` (`use-live-announcer.test.tsx`). */
    const store: { -readonly [K in keyof DraftPiecesStore]: DraftPiecesStore[K] } = draftPieces;
    const original = store.forgetScope;
    const forgotten: string[] = [];
    store.forgetScope = async (scope) => {
      forgotten.push(scope);
    };
    try {
      const { accountVault } = await import('./device-accounts');

      accountVault.forget('u-ada');
      const limite = Date.now() + 2000;
      while (forgotten.length === 0 && Date.now() < limite) await new Promise((resolve) => setTimeout(resolve, 5));

      expect(forgotten).toEqual(['u_u-ada']);
    } finally {
      store.forgetScope = original;
    }
  });
});

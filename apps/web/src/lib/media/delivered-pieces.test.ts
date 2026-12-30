import { afterAll, describe, expect, test } from 'bun:test';

import { QueryClient } from '@tanstack/react-query';

import { endRevokedSession, forgetAccountCaches } from '@/lib/api/account-caches';
import { installAppCacheHooks } from '@/lib/api/app-cache-hooks';
import type { Credential } from '@/lib/api/http';
import { createSessionStore, sessionStore, type SessionStoreApi } from '@/lib/api/session';
import { endToEndRegimeLedger } from '@/lib/end-to-end-regime-ledger';
import { galleryDigest, GALLERY_SAVED_DB_NAME, GALLERY_SAVED_STORE_NAME, idbGallerySavedRegistry } from '@/lib/gallery/saved-registry';
import { fakeIndexedDb } from '@/lib/share-incoming/idb-double';

import { bindDeliveredPieces, DELIVERED_DB_NAME, deliveredPieces } from './delivered-pieces';
import { savePiece } from './save-piece';
import type { SaveAgainPlace } from './save-again-copy';

const sessionBefore = sessionStore.getState().session;
afterAll(() => sessionStore.setState({ session: sessionBefore }));

/**
 * CE QU'UN COMPTE A ENREGISTRÉ NE REGARDE QUE LUI (#25951) — sur un navigateur
 * partagé, un autre compte n'apprend rien, et la trace part avec la session.
 */
const photo = { id: 'att-1', fileUrl: 'https://cdn/a.jpg', mimeType: 'image/jpeg', originalName: 'a.jpg' };

const signIn = (session: SessionStoreApi, id: string): void =>
  session.getState().establish({ user: { id, username: id }, token: `jwt-${id}`, sessionToken: `s-${id}`, expiresIn: 86_400 });

/** L'effacement se charge à la demande : l'attendre lui, et non un délai que son premier chargement dépasse. */
const settle = async () => {
  await import('@/lib/api/account-databases');
  await new Promise((resolve) => setTimeout(resolve, 5));
};

function device() {
  const idb = fakeIndexedDb();
  const session = createSessionStore({ storage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined } });
  const asked: SaveAgainPlace[] = [];
  const hooks: { onDeliver?: () => void } = {};
  const save = () =>
    savePiece(photo, {
      saver: null,
      delivered: deliveredPieces({ session, factory: idb.factory }),
      ask: async (place) => {
        asked.push(place);
        return 'keep';
      },
      portal: async () => ({
        deliver: async () => {
          hooks.onDeliver?.();
          return 'delivered' as const;
        },
      }),
      fetch: {
        deps: {
          credential: (): Credential => ({ kind: 'registered', token: 't' }) as Credential,
          fetchImpl: (async () => new Response('pixels', { status: 200, headers: { 'content-type': 'image/jpeg' } })) as unknown as typeof fetch,
        },
      },
    });
  const rows = () => [...idb.rowsOf(DELIVERED_DB_NAME, GALLERY_SAVED_STORE_NAME).keys()];
  return { idb, session, asked, hooks, save, rows };
}

const forgetting = { cacheStorage: { keys: async () => [], delete: async () => false }, publications: { clear: async () => undefined } };

describe('ce que Meeshy a livré appartient au compte courant', () => {
  test('A, toujours connecté, a la question', async () => {
    const { session, asked, save } = device();
    signIn(session, 'a');
    expect(await save()).toBe('media.viewer.saved');
    expect(await save()).toBe('media.viewer.already_saved');
    expect(asked).toEqual(['app']);
  });

  test('B n’a pas la question pour un média enregistré par A', async () => {
    const { session, asked, save } = device();
    signIn(session, 'a');
    await save();
    signIn(session, 'b');
    expect(await save()).toBe('media.viewer.saved');
    expect(asked).toEqual([]);
  });

  test('sans compte identifiable : rien n’est lu ni écrit, le fichier part', async () => {
    const { asked, save, rows } = device();
    expect(await save()).toBe('media.viewer.saved');
    expect(await save()).toBe('media.viewer.saved');
    expect(asked).toEqual([]);
    expect(rows()).toEqual([]);
  });

  test('A parti pendant l’enregistrement : rien n’est écrit après son départ', async () => {
    const { session, hooks, save, rows } = device();
    signIn(session, 'a');
    hooks.onDeliver = () => session.getState().clearSession();
    expect(await save()).toBe('media.viewer.saved');
    expect(rows()).toEqual([]);
  });
});

describe('la trace part avec la session, celle de la galerie reste', () => {
  const withBoth = async () => {
    const world = device();
    signIn(world.session, 'a');
    await world.save();
    const digest = await galleryDigest(new Blob(['pixels']));
    await idbGallerySavedRegistry(world.idb.factory).mark(digest, '/p/Meeshy/a.jpg');
    expect(world.rows()).toHaveLength(2);
    return { ...world, gallery: () => [...world.idb.rowsOf(GALLERY_SAVED_DB_NAME, GALLERY_SAVED_STORE_NAME).keys()], digest };
  };

  test('déconnexion', async () => {
    const { idb, session, rows, gallery, digest } = await withBoth();
    session.getState().clearSession();
    forgetAccountCaches({ userId: 'a', indexedDb: idb.factory, ...forgetting });
    await settle();
    expect(rows()).toEqual([]);
    expect(gallery()).toEqual([digest]);
  });

  test('déconnexion forcée : session refusée par la passerelle', async () => {
    const { idb, session, rows, gallery, digest } = await withBoth();
    const held = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
    Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: idb.factory });
    try {
      endRevokedSession(session, forgetting);
    } finally {
      if (held === undefined) Reflect.deleteProperty(globalThis, 'indexedDB');
      else Object.defineProperty(globalThis, 'indexedDB', held);
    }
    await settle();
    expect(rows()).toEqual([]);
    expect(gallery()).toEqual([digest]);
  });

  test('changement de compte : les siennes partent, celles des autres comptes restent (#8682)', async () => {
    const { idb, session, rows, gallery, digest } = await withBoth();
    await idbGallerySavedRegistry(idb.factory, DELIVERED_DB_NAME).mark('c:att-9', null);
    const unbind = bindDeliveredPieces({ session, factory: idb.factory });
    signIn(session, 'b');
    await settle();
    expect(rows()).toEqual(['c:att-9']);
    expect(gallery()).toEqual([digest]);
    unbind();
  });

  test('l’application pose cet oubli avec les crochets de son cache', async () => {
    const idb = fakeIndexedDb();
    const saved = idbGallerySavedRegistry(idb.factory, DELIVERED_DB_NAME);
    await saved.mark('a:att-1', null);
    await saved.mark('c:att-9', null);
    const held = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
    Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: idb.factory });
    try {
      signIn(sessionStore, 'a');
      installAppCacheHooks(new QueryClient(), endToEndRegimeLedger);
      signIn(sessionStore, 'b');
      await settle();
      expect([...idb.rowsOf(DELIVERED_DB_NAME, GALLERY_SAVED_STORE_NAME).keys()]).toEqual(['c:att-9']);
    } finally {
      sessionStore.getState().clearSession();
      if (held === undefined) Reflect.deleteProperty(globalThis, 'indexedDB');
      else Object.defineProperty(globalThis, 'indexedDB', held);
    }
    await settle();
  });

  test('un jeton renouvelé n’est pas un changement de compte', async () => {
    const { idb, session, rows } = await withBoth();
    const unbind = bindDeliveredPieces({ session, factory: idb.factory });
    signIn(session, 'a');
    await settle();
    expect(rows()).toHaveLength(2);
    unbind();
  });
});

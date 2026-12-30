import { describe, expect, test } from 'bun:test';

import { fakeIndexedDb } from './idb-double';
import { LEGACY_SHARE_KEY, SHARE_DB_NAME, SHARE_MAX_AGE_MS, SHARE_STORE_NAME, takeWebShare } from './web-inbox';

/**
 * LA BOÎTE DE RÉCEPTION DU WEB (#8884) — ce que `sw-share-target.js` a rangé
 * est lu UNE fois par la page, puis purgé : un partage ne se rejoue pas, et
 * aucun fichier d'un tiers ne reste sur l'appareil au-delà de son usage.
 * Le jumeau avec le worker est prouvé dans `sw-share-target.test.ts`.
 */
const NOW = 1_800_000_000_000;

const ID = `${NOW - 1000}-a1`;

const seed = (receivedAt: number, extra: Record<string, unknown> = {}, id = ID) => {
  const store = fakeIndexedDb();
  store.put(SHARE_DB_NAME, SHARE_STORE_NAME, id, { receivedAt, files: [], text: 'Bonjour', title: '', url: '', ...extra });
  return store;
};

const take = (store: ReturnType<typeof fakeIndexedDb>, id: string | null = ID) =>
  takeWebShare({ id, indexedDB: store.factory, now: () => NOW, whenReceived: async () => undefined });
const rowsIn = (store: ReturnType<typeof fakeIndexedDb>) => store.rowsOf(SHARE_DB_NAME, SHARE_STORE_NAME);

describe('takeWebShare — lire le partage reçu, puis le purger', () => {
  test('rend le partage reçu et le retire du magasin', async () => {
    const store = seed(NOW - 1000);
    expect(await take(store)).toMatchObject({ text: 'Bonjour', files: [] });
    expect(rowsIn(store).size).toBe(0);
  });

  test('rien de reçu : null', async () => {
    expect(await take(fakeIndexedDb())).toBeNull();
  });

  test('un partage plus vieux que l’heure est purgé et jamais rendu', async () => {
    const store = seed(NOW - SHARE_MAX_AGE_MS - 1);
    expect(await take(store)).toBeNull();
    expect(rowsIn(store).size).toBe(0);
  });

  test('une entrée malformée est purgée et rend null', async () => {
    const store = seed(NOW, { files: 'pas-une-liste' });
    expect(await take(store)).toBeNull();
    expect(rowsIn(store).size).toBe(0);
  });

  test('un stockage indisponible rend null, sans lever', async () => {
    const store = fakeIndexedDb();
    store.failOpen();
    expect(await take(store)).toBeNull();
    expect(await takeWebShare({ id: ID, indexedDB: undefined, now: () => NOW, whenReceived: async () => undefined })).toBeNull();
  });

  /* #26814 — le worker est mort en le rangeant : son verrou est libre, sa ligne n'a jamais reçu ses fichiers. */
  test('un partage annoncé et jamais rangé est perdu, et purgé', async () => {
    const store = fakeIndexedDb();
    store.put(SHARE_DB_NAME, SHARE_STORE_NAME, ID, { receivedAt: NOW - 1000, receiving: true });
    expect(await take(store)).toBe('lost');
    expect(rowsIn(store).size).toBe(0);
  });

  test('lire un partage laisse les autres en place, sauf ceux qui ont plus d’une heure', async () => {
    const store = seed(NOW - 1000);
    const [waiting, forgotten] = [`${NOW - 500}-b2`, `${NOW - SHARE_MAX_AGE_MS - 1}-c3`];
    [waiting, forgotten].forEach((id) => store.put(SHARE_DB_NAME, SHARE_STORE_NAME, id, { receivedAt: NOW, files: [], text: 'autre', title: '', url: '' }));
    await take(store);
    expect([...rowsIn(store).keys()]).toEqual([waiting]);
  });

  test('l’adresse nue lit le partage d’un worker d’avant, qui n’avait qu’une clé', async () => {
    const store = seed(NOW - 1000, {}, LEGACY_SHARE_KEY);
    expect(await take(store, null)).toMatchObject({ text: 'Bonjour' });
    expect(rowsIn(store).size).toBe(0);
  });
});

import { describe, expect, test } from 'bun:test';

import { fakeIndexedDb } from '@/lib/share-incoming/idb-double';

import { SEND_QUEUE_DB_NAME } from './device-records';
import { idbSendQueueStorage, type StoredSendJob } from './send-queue';
import type { SendRunSnapshot } from './send-sheet-run';

/**
 * LES FICHIERS D'UN ENVOI S'ÉCRIVENT UNE FOIS (#26826) — un changement d'état
 * n'écrit que l'état, et rien ne reste sur l'appareil d'un envoi terminé.
 */
const STORE = 'jobs';
const photo = new File([new Uint8Array(8)], 'mer.jpg', { type: 'image/jpeg' });

const jobOf = (id: string, createdAt = 1): StoredSendJob => ({
  id,
  createdAt,
  viewerId: 'me',
  entries: [],
  payload: { kind: 'files', files: [photo] } as unknown as StoredSendJob['payload'],
  language: 'fr',
  labels: {},
});

const at = (completed: number): SendRunSnapshot => ({ statuses: {}, completed: { 'conversation:c1': completed }, clientIds: {}, conversations: {}, uploads: {}, media: {} });

const holdsFile = (value: unknown): boolean => value instanceof File || (typeof value === 'object' && value !== null && Object.values(value).some(holdsFile));

describe('le stockage de la file d’envoi', () => {
  test('dix changements d’état : les fichiers ne s’écrivent qu’une fois, et l’envoi se relit entier', async () => {
    const db = fakeIndexedDb();
    const storage = idbSendQueueStorage(db.factory);
    await storage.add(jobOf('j1'));
    for (let step = 1; step <= 10; step += 1) await storage.update({ ...jobOf('j1'), snapshot: at(step), revision: step });

    expect(db.writtenTo(SEND_QUEUE_DB_NAME).filter(holdsFile)).toHaveLength(1);
    expect(await storage.load()).toEqual([{ ...jobOf('j1'), snapshot: at(10), revision: 10 }]);
  });

  test('un envoi fini quitte l’appareil avec ses fichiers ; les autres envois et les brouillons restent', async () => {
    const db = fakeIndexedDb();
    db.put(SEND_QUEUE_DB_NAME, STORE, 'brouillon', { text: 'à garder' });
    const storage = idbSendQueueStorage(db.factory);
    await storage.add(jobOf('j1'));
    await storage.add(jobOf('j2', 2));
    await storage.update({ ...jobOf('j1'), snapshot: at(1), revision: 1 });
    await storage.remove(['j1']);
    expect((await storage.load()).map(({ id }) => id)).toEqual(['j2']);
    await storage.remove(['j2']);
    expect([...db.rowsOf(SEND_QUEUE_DB_NAME, STORE).keys()]).toEqual(['brouillon']);
  });

  test('une file écrite par la version d’avant se relit, puis prend la nouvelle forme', async () => {
    const db = fakeIndexedDb();
    const before = { ...jobOf('j1'), snapshot: at(1) };
    db.put(SEND_QUEUE_DB_NAME, STORE, 'all', [before]);
    const storage = idbSendQueueStorage(db.factory);
    expect(await storage.load()).toEqual([before]);
    await storage.update({ ...before, snapshot: at(2), revision: 1 });
    expect(await storage.load()).toEqual([{ ...before, snapshot: at(2), revision: 1 }]);
    expect(db.rowsOf(SEND_QUEUE_DB_NAME, STORE).has('all')).toBe(false);
  });

  test('l’écriture d’un autre onglet n’efface ni mes fichiers ni les siens', async () => {
    const db = fakeIndexedDb();
    const mine = idbSendQueueStorage(db.factory);
    const other = idbSendQueueStorage(db.factory);
    await mine.add(jobOf('j1'));
    await other.add(jobOf('j2', 2));
    await mine.update({ ...jobOf('j1'), snapshot: at(1), revision: 1 });
    expect(await mine.load()).toEqual([{ ...jobOf('j1'), snapshot: at(1), revision: 1 }, jobOf('j2', 2)]);
  });

  test('un stockage qui refuse d’écrire le dit', async () => {
    const db = fakeIndexedDb();
    const storage = idbSendQueueStorage(db.factory);
    db.failWrites();
    expect(await storage.add(jobOf('j1')).then(() => 'écrit', () => 'refusé')).toBe('refusé');
  });

  /** Tels que les deux versions servies les ont écrits : #26826 (`send-queue` + `send-job:`), puis avant elle (`all`). */
  const heldByBothVersions = () => {
    const db = fakeIndexedDb();
    db.put(SEND_QUEUE_DB_NAME, STORE, 'all', [jobOf('ancien')]);
    db.put(SEND_QUEUE_DB_NAME, STORE, 'send-queue', [{ id: 'j1', snapshot: at(1) }, { id: 'j2' }]);
    db.put(SEND_QUEUE_DB_NAME, STORE, 'send-job:j1', jobOf('j1'));
    db.put(SEND_QUEUE_DB_NAME, STORE, 'send-job:j2', jobOf('j2', 2));
    return { db, keys: () => [...db.rowsOf(SEND_QUEUE_DB_NAME, STORE).keys()].sort() };
  };
  const ids = (rows: readonly StoredSendJob[]) => rows.map(({ id }) => id).sort();

  test('les deux anciens rangements se reprennent, avancement compris, et ne laissent rien', async () => {
    const { db, keys } = heldByBothVersions();
    const storage = idbSendQueueStorage(db.factory);
    const rows = await storage.load();
    expect(ids(rows)).toEqual(['ancien', 'j1', 'j2']);
    expect(rows.find(({ id }) => id === 'j1')).toEqual({ ...jobOf('j1'), snapshot: at(1) });
    expect(keys()).toEqual(['send-state:ancien', 'send-state:j1', 'send-state:j2', 'send:ancien', 'send:j1', 'send:j2', 'taken']);
    await storage.remove(['ancien', 'j1', 'j2']);
    expect(keys()).toEqual(['taken']);
  });

  test('repris une fois, un envoi qu’un vieil onglet réécrit ne revient ni ne recule', async () => {
    const { db } = heldByBothVersions();
    const storage = idbSendQueueStorage(db.factory);
    await storage.load();
    await storage.update({ ...jobOf('j1'), snapshot: at(3), revision: 1 });
    await storage.remove(['ancien', 'j2']);
    db.put(SEND_QUEUE_DB_NAME, STORE, 'all', [jobOf('ancien')]);
    db.put(SEND_QUEUE_DB_NAME, STORE, 'send-queue', [{ id: 'j1', snapshot: at(1) }, { id: 'j2' }]);
    db.put(SEND_QUEUE_DB_NAME, STORE, 'send-job:j1', jobOf('j1'));
    db.put(SEND_QUEUE_DB_NAME, STORE, 'send-job:j2', jobOf('j2', 2));
    expect(await storage.load()).toEqual([{ ...jobOf('j1'), snapshot: at(3), revision: 1 }]);
  });

  test('stockage plein : l’ancien rangement se lit tel quel, et ce qui se retire part avec ses fichiers', async () => {
    const { db, keys } = heldByBothVersions();
    const storage = idbSendQueueStorage(db.factory);
    db.failWrites();
    expect(ids(await storage.load())).toEqual(['ancien', 'j1', 'j2']);
    await storage.remove(['ancien', 'j1']);
    expect(keys()).not.toContain('send-job:j1');
    expect(keys()).not.toContain('all');
    expect(ids(await storage.load()).filter((id) => id !== 'j2')).toEqual([]);
  });

  test('un progrès n’écrit pas un envoi qu’un autre onglet a retiré', async () => {
    const db = fakeIndexedDb();
    const storage = idbSendQueueStorage(db.factory);
    await storage.add(jobOf('j1'));
    await idbSendQueueStorage(db.factory).remove(['j1']);
    await storage.update({ ...jobOf('j1'), snapshot: at(1), revision: 1 });
    expect([...db.rowsOf(SEND_QUEUE_DB_NAME, STORE).keys()]).toEqual([]);
  });
});

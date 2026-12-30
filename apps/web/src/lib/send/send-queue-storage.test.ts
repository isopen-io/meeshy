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
    await storage.save([jobOf('j1')]);
    for (let step = 1; step <= 10; step += 1) await storage.save([{ ...jobOf('j1'), snapshot: at(step) }]);

    expect(db.writtenTo(SEND_QUEUE_DB_NAME).filter(holdsFile)).toHaveLength(1);
    expect(await storage.load()).toEqual([{ ...jobOf('j1'), snapshot: at(10) }]);
  });

  test('un envoi fini quitte l’appareil avec ses fichiers ; les autres envois et les brouillons restent', async () => {
    const db = fakeIndexedDb();
    db.put(SEND_QUEUE_DB_NAME, STORE, 'brouillon', { text: 'à garder' });
    const storage = idbSendQueueStorage(db.factory);
    await storage.save([jobOf('j1'), jobOf('j2', 2)]);
    await storage.save([jobOf('j2', 2)]);
    expect((await storage.load()).map(({ id }) => id)).toEqual(['j2']);
    await storage.save([]);
    expect([...db.rowsOf(SEND_QUEUE_DB_NAME, STORE).keys()]).toEqual(['brouillon']);
  });

  test('une file écrite par la version d’avant se relit, puis prend la nouvelle forme', async () => {
    const db = fakeIndexedDb();
    const before = { ...jobOf('j1'), snapshot: at(1) };
    db.put(SEND_QUEUE_DB_NAME, STORE, 'all', [before]);
    const storage = idbSendQueueStorage(db.factory);
    expect(await storage.load()).toEqual([before]);
    await storage.save([before]);
    expect(await storage.load()).toEqual([before]);
    expect(db.rowsOf(SEND_QUEUE_DB_NAME, STORE).has('all')).toBe(false);
  });

  test('des fichiers qu’un autre onglet a effacés reviennent à l’écriture suivante', async () => {
    const db = fakeIndexedDb();
    const mine = idbSendQueueStorage(db.factory);
    const other = idbSendQueueStorage(db.factory);
    await mine.save([jobOf('j1')]);
    await other.save([jobOf('j2', 2)]);
    await mine.save([{ ...jobOf('j1'), snapshot: at(1) }]);
    expect(await mine.load()).toEqual([{ ...jobOf('j1'), snapshot: at(1) }]);
  });

  test('un stockage qui refuse d’écrire le dit', async () => {
    const db = fakeIndexedDb();
    const storage = idbSendQueueStorage(db.factory);
    db.failWrites();
    expect(await storage.save([jobOf('j1')]).then(() => 'écrit', () => 'refusé')).toBe('refusé');
  });
});

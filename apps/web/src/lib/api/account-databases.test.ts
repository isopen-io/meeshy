import { describe, expect, test } from 'bun:test';

import { idbGallerySavedRegistry } from '@/lib/gallery/saved-registry';
import { createFakeIndexedDB } from '@/test-support/fake-indexed-db';

import { ACCOUNT_DATABASE_NAMES, forgetAccountCaches } from './account-caches';
import { forgetAccountRows } from './account-databases';
import { idbTusCheckpointStore, sweepTusCheckpoints } from './tus-checkpoint';

/** Un appareil dont une seule base refuse d'écrire, et le nom de celles qu'on y supprime. */
function deviceRefusing(refused: string) {
  const healthy = createFakeIndexedDB();
  const broken = createFakeIndexedDB();
  broken.abortCommits();
  const deleted: string[] = [];
  const factory = {
    open: (name: string, version?: number) => (name === refused ? broken : healthy).open(name, version),
    deleteDatabase: (name: string) => void deleted.push(name),
  } as unknown as IDBFactory;
  return { factory, deleted };
}

describe('une base qui refuse l’effacement d’un compte part entière (#8682)', () => {
  for (const name of ACCOUNT_DATABASE_NAMES) {
    test(`« ${name} » refuse ⇒ elle seule est supprimée, les lignes des autres comptes restent ailleurs`, async () => {
      const { factory, deleted } = deviceRefusing(name);
      await forgetAccountRows('ada', factory);
      expect(deleted).toEqual([name]);
    });
  }

  test('la déconnexion passe par ce repli', async () => {
    const { factory, deleted } = deviceRefusing('meeshy-delivered');
    forgetAccountCaches({
      userId: 'ada',
      storage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined },
      cacheStorage: { keys: async () => [], delete: async () => false },
      indexedDb: factory,
      publications: { clear: async () => undefined },
    });
    const until = Date.now() + 2_000;
    while (deleted.length === 0 && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 5));
    expect(deleted).toEqual(['meeshy-delivered']);
  });

  test('quand tout s’efface, aucune base ne part', async () => {
    const { factory, deleted } = deviceRefusing('aucune');
    await forgetAccountRows('ada', factory);
    expect(deleted).toEqual([]);
  });

  test('hors de l’effacement d’un compte, une base qui refuse reste silencieuse', async () => {
    const saved = deviceRefusing('meeshy-delivered');
    const registry = idbGallerySavedRegistry(saved.factory, 'meeshy-delivered');
    await registry.mark('k', null);
    await registry.forget('k');
    expect(await registry.lookup('k')).toBeNull();

    const tus = deviceRefusing('meeshy-tus');
    await sweepTusCheckpoints(0, tus.factory);
    await idbTusCheckpointStore(tus.factory).remove('k');
    expect([...saved.deleted, ...tus.deleted]).toEqual([]);
  });
});

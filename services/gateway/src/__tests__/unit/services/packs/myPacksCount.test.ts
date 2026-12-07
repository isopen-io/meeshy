/**
 * `countMyPacks` — « Mes packs » de « Mes contenus » (#19398). La liste que la
 * rangée ouvre (`MyPacksView`, iOS) est la vitrine `GET /packs/shop`, tous
 * domaines, réduite aux packs `installed`. Le compte lit la MÊME source : les
 * `catalogue(userId)` des domaines servis, jamais les lignes de possession —
 * un pack gratuit installé est listé sans ligne, un pack acheté puis retiré a
 * une ligne et n'est plus listé.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { countMyPacks, type ShopCatalogs } from '../../../../services/packs/myPacksCount';

const USER = '68b000000000000000000001';

const catalogOf = (packs: readonly { slug: string; installed?: boolean }[]) => ({
  catalogue: async (userId: string) => (userId === USER ? packs : []),
});

describe('countMyPacks — la vitrine réduite aux packs installés', () => {
  it('compte les packs installés de tous les domaines servis', async () => {
    const catalogs: ShopCatalogs = {
      sticker: catalogOf([{ slug: 'mee', installed: true }, { slug: 'chats-fous', installed: true }, { slug: 'autre', installed: false }]),
      'glory-frame': catalogOf([{ slug: 'aurore', installed: true }]),
      wallpaper: catalogOf([{ slug: 'dunes', installed: false }]),
    };

    expect(await countMyPacks({ catalogs, userId: USER })).toBe(3);
  });

  it('un pack possédé mais retiré ne compte pas ; un pack gratuit installé compte', async () => {
    const catalogs: ShopCatalogs = {
      'glory-frame': catalogOf([{ slug: 'achete-retire', installed: false }, { slug: 'gratuit-installe', installed: true }]),
    };

    expect(await countMyPacks({ catalogs, userId: USER })).toBe(1);
  });

  it('un pack sans drapeau `installed` lisible ne compte pas', async () => {
    const catalogs: ShopCatalogs = { lens: catalogOf([{ slug: 'muet' }]) };

    expect(await countMyPacks({ catalogs, userId: USER })).toBe(0);
  });

  it("une vitrine qui échoue fait échouer le compte : jamais un chiffre amputé d'un domaine", async () => {
    const catalogs: ShopCatalogs = {
      sticker: catalogOf([{ slug: 'mee', installed: true }]),
      wallpaper: { catalogue: async () => { throw new Error('boom'); } },
    };

    await expect(countMyPacks({ catalogs, userId: USER })).rejects.toThrow('boom');
  });
});

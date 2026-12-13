/**
 * Les packs de stickers INCLUS (Mee, Meo, Mee & Meo) à travers la vitrine et la
 * route de retrait (#10738) : jamais retirables (409 `PACK_NOT_REMOVABLE`), et
 * nommés dans les sept langues pour que la description suive l'interface.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { type FastifyRequest } from 'fastify';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() }), error: jest.fn() },
}));

import { packsShopRoutes } from '../../../routes/packs-shop';
import { builtinStickerPackNames } from '../../../services/packs/stickerPackNames';
import { buildPackIndex } from '../../../services/packs/PackIndex';
import { readStickerPackRevisionFile } from '../../../services/stickers/StickerPackRevisions';
import { shelve, stickerManifestBytes, stickerRegistryEntry, type MemoryStore } from '../services/packs/sticker-pack-revisions.fixtures';

const catalog = { catalogue: async () => [{ slug: 'mee', name: 'Mee', description: 'fr', builtin: true, installed: true }, { slug: 'tiers', name: 'T', description: '', builtin: false, installed: false }] };

function officialIndex() {
  const store: MemoryStore = new Map();
  const kawaii = shelve(store, stickerManifestBytes({ pack: 'kawaii', rev: 2, name: 'Kawaii' }));
  return buildPackIndex({
    registries: [
      [
        stickerRegistryEntry('kawaii', 2, kawaii, {
          order: 3,
          installedByDefault: false,
          names: { fr: { name: 'Kawaii', description: 'Tout mignon.' }, en: { name: 'Kawaii', description: 'So cute.' } },
        }),
      ],
    ],
    retained: [],
    stickerManifest: (ref) => readStickerPackRevisionFile(store.get(ref.src) ?? null, ref),
  });
}

async function shopOf(packs: readonly object[]) {
  const app = Fastify({ logger: false });
  app.decorate('prisma', {} as never);
  app.decorate('authenticate', async (request: FastifyRequest) => {
    (request as unknown as Record<string, unknown>).authContext = { type: 'user', isAuthenticated: true, isAnonymous: false, userId: 'u1', registeredUser: { id: 'u1', role: 'USER' } };
  });
  await app.register(packsShopRoutes, { prefix: '/packs/shop', catalogs: { sticker: { catalogue: async () => packs } }, balance: async () => 0, index: officialIndex() });
  await app.ready();
  return app;
}

async function shop() {
  const app = Fastify({ logger: false });
  app.decorate('prisma', {} as never);
  app.decorate('authenticate', async (request: FastifyRequest) => {
    (request as unknown as Record<string, unknown>).authContext = { type: 'user', isAuthenticated: true, isAnonymous: false, userId: 'u1', registeredUser: { id: 'u1', role: 'USER' } };
  });
  await app.register(packsShopRoutes, { prefix: '/packs/shop', catalogs: { sticker: catalog }, balance: async () => 0 });
  await app.ready();
  return app;
}

describe('la vitrine des stickers inclus (#10738)', () => {
  it('un intégré est servi non retirable et nommé en sept langues ; un pack tiers reste inchangé', async () => {
    const app = await shop();
    const res = await app.inject({ method: 'GET', url: '/packs/shop' });
    const [mee, tiers] = res.json().data.domains[0].packs;
    expect(mee.removable).toBe(false);
    expect(Object.keys(mee.names).sort()).toEqual(['ar', 'de', 'en', 'es', 'fr', 'it', 'pt']);
    expect(mee.names.en.description).not.toBe(mee.names.fr.description);
    expect(tiers.removable).toBeUndefined();
    expect(tiers.names).toBeUndefined();
    await app.close();
  });

  it('chaque intégré a ses sept descriptions', () => {
    for (const slug of ['mee', 'meo', 'mee-et-meo']) {
      const names = builtinStickerPackNames(slug)!;
      expect(Object.values(names).every((text) => text.description !== '' && text.name !== '')).toBe(true);
    }
    expect(builtinStickerPackNames('inconnu')).toBeNull();
  });
});

describe('la vitrine des stickers officiels versionnés (#23246, #23735)', () => {
  it('un pack officiel est servi avec ses noms, sa loi de retrait et sa version, pour s’installer au geste', async () => {
    const app = await shopOf([{ slug: 'kawaii', name: 'Kawaii', description: 'Tout mignon.', builtin: false, installed: false }]);
    const res = await app.inject({ method: 'GET', url: '/packs/shop' });
    const [kawaii] = res.json().data.domains[0].packs;
    expect(kawaii).toMatchObject({ slug: 'kawaii', removable: true, origin: 'official', version: 2, installedByDefault: false });
    expect(kawaii.names).toEqual({ fr: { name: 'Kawaii', description: 'Tout mignon.' }, en: { name: 'Kawaii', description: 'So cute.' } });
    await app.close();
  });
});

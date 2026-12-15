/**
 * `GET /publishers/:slug/shops` (#24020) à travers la VRAIE route : les
 * boutiques d'un créateur, celles où il a des créations seulement, chaque pack
 * avec ses exemples et l'état d'installation DU LECTEUR.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { type FastifyRequest } from 'fastify';
import { MEESHY_PUBLISHER } from '@meeshy/shared/types/pack-publisher';
import { parsePublisherShops } from '@meeshy/shared/types/publisher-shops';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() }), error: jest.fn() },
}));

import { packPublisherRoutes } from '../../../routes/pack-publishers';
import type { PackPublishers } from '../../../services/packs/PackPublishers';
import type { ShopCatalogs } from '../../../services/packs/myPacksCount';
import { EMPTY_PACK_INDEX } from '../../../services/packs/PackIndex';

const STUDIO = { slug: 'studio-lumiere', name: 'Studio Lumière', verified: false, official: false };
const KNOWN = new Map([
  ['meeshy', MEESHY_PUBLISHER],
  ['studio-lumiere', STUDIO],
]);

const publishers = { bySlug: async (slug: string) => KNOWN.get(slug) ?? null } as unknown as PackPublishers;

const pack = (slug: string, publisher: object, installedFor: ReadonlySet<string>, userId: string) => ({
  slug,
  name: slug,
  description: '',
  author: 'Meeshy',
  publisher,
  builtin: false,
  status: 'approved',
  itemCount: 9,
  coverUrl: null,
  installed: installedFor.has(userId),
  installCount: 0,
  removable: true,
});

const catalogs: ShopCatalogs = {
  sticker: { catalogue: async (userId) => [pack('amour', MEESHY_PUBLISHER, new Set(['lecteur-a']), userId), pack('chats', STUDIO, new Set(), userId)] },
  banner: { catalogue: async (userId) => [pack('ciel', MEESHY_PUBLISHER, new Set(), userId)] },
  'glory-frame': { catalogue: async (userId) => [pack('gloire', MEESHY_PUBLISHER, new Set(), userId)] },
  wallpaper: { catalogue: async (userId) => [pack('fond', STUDIO, new Set(), userId)] },
};

const examples = async ({ slug }: { readonly slug: string }) => ({
  examples: Array.from({ length: 5 }, (_, i) => ({ key: `${slug}-${i}`, image: `/api/v1/pack-assets/${String(i).repeat(16)}.webp` })),
});

async function build() {
  let who = 'lecteur-a';
  const app = Fastify({ logger: false });
  app.decorate('authenticate', async (request: FastifyRequest) => {
    (request as unknown as Record<string, unknown>).authContext = { type: 'user', isAuthenticated: true, isAnonymous: false, userId: who, registeredUser: { id: who, role: 'USER' } };
  });
  await app.register(packPublisherRoutes, { publishers, shops: { catalogs, index: EMPTY_PACK_INDEX, examples } });
  await app.ready();
  return { app, as: (userId: string) => (who = userId) };
}

describe('GET /publishers/:slug/shops — les boutiques d’un créateur (#24020)', () => {
  it('sert les trois boutiques de Meeshy, chacune avec ses packs et leurs exemples', async () => {
    const { app } = await build();
    const res = await app.inject({ method: 'GET', url: '/meeshy/shops' });
    expect(res.statusCode).toBe(200);
    const body = parsePublisherShops(res.json().data);
    expect(body?.publisher).toEqual(MEESHY_PUBLISHER);
    expect(body?.shops.map((shop) => [shop.shop, shop.packs.map((p) => p.slug)])).toEqual([
      ['stickers', ['amour']],
      ['decorations', ['ciel']],
      ['achievements', ['gloire']],
    ]);
    expect(body?.shops[0]?.packs[0]?.examples).toHaveLength(5);
  });

  it('une boutique sans création du créateur est absente — un fond d’écran n’ouvre aucune boutique', async () => {
    const { app } = await build();
    const body = (await app.inject({ method: 'GET', url: '/studio-lumiere/shops' })).json().data;
    expect(body.shops.map((shop: { shop: string }) => shop.shop)).toEqual(['stickers']);
    expect(JSON.stringify(body)).not.toContain('fond');
  });

  it('dit, pour CE lecteur, si chaque pack est installé (Supprimer) ou non (Télécharger)', async () => {
    const { app, as } = await build();
    const installedOf = async () => (await app.inject({ method: 'GET', url: '/meeshy/shops?shops=stickers' })).json().data.shops[0].packs[0];
    expect(await installedOf()).toMatchObject({ slug: 'amour', installed: true, removable: true });
    as('lecteur-b');
    expect(await installedOf()).toMatchObject({ slug: 'amour', installed: false });
  });

  it('?shops= réduit aux boutiques voulues ; une boutique inconnue est ignorée, jamais un 400', async () => {
    const { app } = await build();
    const res = await app.inject({ method: 'GET', url: '/meeshy/shops?shops=achievements,demain' });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.shops.map((shop: { shop: string }) => shop.shop)).toEqual(['achievements']);
  });

  it('un créateur inconnu rend 404 PUBLISHER_NOT_FOUND', async () => {
    const { app } = await build();
    const res = await app.inject({ method: 'GET', url: '/inconnu/shops' });
    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe('PUBLISHER_NOT_FOUND');
  });

  it('les routes d’éditeur existantes ne changent pas', async () => {
    const { app } = await build();
    expect((await app.inject({ method: 'GET', url: '/meeshy' })).statusCode).toBe(200);
  });
});

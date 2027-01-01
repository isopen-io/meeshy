/**
 * LA VITRINE D'ÉVÉNEMENT (#16272) : la gateway est la seule source de vérité de
 * la fenêtre. À `now` simulée, un pack rattaché entre et sort de la vitrine ;
 * quand un pack rattaché est offert, la réponse porte `currentEvent` (id, noms
 * localisés, fenêtre) ; sans événement offert, elle n'en porte pas. Le
 * possesseur ou l'installé garde son pack hors fenêtre — la fenêtre gouverne
 * l'offre, jamais la possession.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { type FastifyRequest } from 'fastify';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() }), error: jest.fn() },
}));

import { packsShopRoutes } from '../../../routes/packs-shop';
import { PackCatalog } from '../../../services/packs/PackCatalog';
import { appearancePackSpec } from '../../../services/packs/appearancePackSpec';
import { buildPackIndex } from '../../../services/packs/PackIndex';
import { appearancePrisma } from '../routes/appearance-packs.harness';

const ALICE = '68b0000000000000000000a1';
const CHRISTMAS_SNAPSHOT = { startsAt: '2026-10-25T00:00:00Z', endsAt: '2027-01-25T00:00:00Z' };
const NEW_YEAR_SNAPSHOT = { startsAt: '2026-11-01T00:00:00Z', endsAt: '2027-02-01T00:00:00Z' };

const sha = (seed: string) => seed.repeat(64).slice(0, 64);
const ref = (seed: string, ext = 'webp') => ({ src: `${sha(seed).slice(0, 16)}.${ext}`, bytes: 1024, sha256: sha(seed) });
const wallpaper = (slug: string, over: Record<string, unknown> = {}) => ({
  slug,
  domain: 'wallpaper',
  origin: 'official',
  version: 1,
  order: 0,
  installedByDefault: false,
  removable: true,
  hidden: false,
  contractSchema: 1,
  cover: ref('a'),
  preview: null,
  contract: ref('c', 'json'),
  strings: { fr: ref('d', 'json') },
  downloadBytes: { story: 1000, square: null },
  names: { fr: { name: `Fond ${slug}`, description: `Le fond ${slug}.` } },
  ...over,
});

function shopAt(now: string) {
  const db = appearancePrisma();
  const index = buildPackIndex({
    registries: [[
      wallpaper('toujours'),
      wallpaper('noel', { order: 1, availability: CHRISTMAS_SNAPSHOT, event: { id: 'christmas', recurrence: 'yearly' } }),
      wallpaper('nouvel-an', { order: 2, availability: NEW_YEAR_SNAPSHOT, event: { id: 'new-year', recurrence: 'yearly' } }),
      wallpaper('noel-payant', { order: 3, price: 30, availability: CHRISTMAS_SNAPSHOT, event: { id: 'christmas', recurrence: 'yearly' } }),
    ]],
    retained: [],
    contractItemKeys: () => ['fond'],
  });
  const clock = () => new Date(now);
  const catalog = new PackCatalog({ prisma: db.prisma, spec: appearancePackSpec({ index, domain: 'wallpaper', now: clock }), now: clock });
  return { db, catalog };
}

async function shopApp(now: string) {
  const { db, catalog } = shopAt(now);
  const app = Fastify({ logger: false });
  app.decorate('prisma', db.prisma as never);
  app.decorate('authenticate', async (request: FastifyRequest) => {
    (request as unknown as Record<string, unknown>).authContext = { type: 'user', isAuthenticated: true, isAnonymous: false, userId: ALICE, registeredUser: { id: ALICE, role: 'USER' } };
  });
  await app.register(packsShopRoutes, { prefix: '/packs/shop', catalogs: { wallpaper: catalog }, balance: async () => 0 });
  await app.ready();
  return { app, db, catalog };
}

const slugsOf = (data: { domains: readonly { packs: readonly { slug: string }[] }[] }): readonly string[] =>
  data.domains.flatMap((section) => section.packs.map((pack) => pack.slug));

describe('la fenêtre gouverne la vitrine (#16272)', () => {
  it('dans la fenêtre de Noël, le pack est en rayon et la vitrine porte l’événement, noms et fenêtre compris', async () => {
    const { app } = await shopApp('2026-11-06T00:00:00Z');
    const res = await app.inject({ method: 'GET', url: '/packs/shop' });
    const data = res.json().data;
    expect(res.statusCode).toBe(200);
    expect(slugsOf(data)).toContain('noel');
    expect(data.currentEvent).toMatchObject({ id: 'christmas', startsAt: '2026-10-25T00:00:00Z', endsAt: '2027-01-25T00:00:00Z' });
    expect(data.currentEvent.names.fr).toBe('Noël');
    expect(data.currentEvent.names.en).toBe('Christmas');
    expect(Object.keys(data.currentEvent.names).sort()).toEqual(['ar', 'de', 'en', 'es', 'fr', 'it', 'pt']);
    await app.close();
  });

  it('au début exact de la fenêtre, l’événement est déjà offert ; à sa fin exacte, il ne l’est plus', async () => {
    const atStart = await shopApp('2026-10-25T00:00:00Z');
    const startData = (await atStart.app.inject({ method: 'GET', url: '/packs/shop' })).json().data;
    expect(slugsOf(startData)).toContain('noel');
    expect(startData.currentEvent?.id).toBe('christmas');
    await atStart.app.close();

    const afterBoth = await shopApp('2027-02-01T00:00:00Z');
    const endData = (await afterBoth.app.inject({ method: 'GET', url: '/packs/shop' })).json().data;
    expect(slugsOf(endData)).not.toContain('noel');
    expect(slugsOf(endData)).not.toContain('nouvel-an');
    expect(endData.currentEvent).toBeUndefined();
    await afterBoth.app.close();
  });

  it('le pack servi porte sa déclaration `event`, pour que les clients sachent à quel événement il est rattaché', async () => {
    const { catalog } = shopAt('2026-11-06T00:00:00Z');
    const noel = (await catalog.catalogue(ALICE)).find((pack) => pack.slug === 'noel');
    expect(noel).toMatchObject({ event: { id: 'christmas', recurrence: 'yearly' } });
  });

  it('hors fenêtre, un non-possesseur ne voit pas le pack et ne peut ni l’installer ni l’acheter', async () => {
    const { catalog } = shopAt('2027-03-01T00:00:00Z');
    expect((await catalog.catalogue(ALICE)).map((pack) => pack.slug)).not.toContain('noel');
    expect(await catalog.setInstalled(ALICE, 'noel', true)).toEqual({ kind: 'not-found' });
    expect(await catalog.purchase(ALICE, 'noel-payant', 'req-1')).toEqual({ kind: 'not-found' });
  });
});

describe('l’objet manqué n’est jamais perdu (#16272)', () => {
  it('possédé, le pack payant reste en rayon et s’installe après la fenêtre de Noël', async () => {
    const { db, catalog } = shopAt('2027-03-01T00:00:00Z');
    await db.prisma.userPackOwnership.create({ data: { userId: ALICE, packKey: 'wallpaper.noel-payant', source: 'event', reference: 'noel' } });
    const pack = (await catalog.catalogue(ALICE)).find((candidate) => candidate.slug === 'noel-payant');
    expect(pack).toMatchObject({ owned: true });
    expect(await catalog.setInstalled(ALICE, 'noel-payant', true)).toMatchObject({ kind: 'done', pack: { installed: true } });
  });
});

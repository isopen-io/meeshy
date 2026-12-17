/**
 * `GET /sticker-packs/aliases` (#23999) — la table d'alias des stickers, servie dans l'enveloppe commune : les trois
 * clients y résolvent un favori, un récent ou un gabarit nommé avant le découpage thématique. Publique (rien de qui
 * la demande n'est lu), sous l'empreinte du fichier du dépôt, 304 sur `If-None-Match`.
 *
 * @jest-environment node
 */
import { describe, expect, it, jest } from '@jest/globals';
import Fastify, { type FastifyReply } from 'fastify';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import { createHash } from 'node:crypto';
import { isReservedPackSlug } from '@meeshy/shared/types/content-pack';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() }), error: jest.fn() },
}));

import { stickerPacksRoutes, STICKER_PACK_ALIASES_CACHE_CONTROL } from '../../../routes/sticker-packs';
import { buildPackIndex } from '../../../services/packs/PackIndex';
import { StickerPacks } from '../../../services/stickers/StickerPacks';
import { loadStickerPackAliases, readStickerPackAliases } from '../../../services/stickers/stickerPackAliases';
import { memoryPrisma } from './sticker-packs.harness';

const TABLE = Buffer.from(
  JSON.stringify({
    generated: 'test',
    version: 1,
    publisher: 'meeshy',
    packs: { 'meeshy-fait-main': { dir: 'fait-main', successors: ['amour', 'humour'] } },
    items: { 'fait-main.coeur': 'amour/coeur' },
  }),
);

async function buildApp() {
  const db = memoryPrisma();
  const index = buildPackIndex({ registries: [], retained: [] });
  const app = Fastify({ logger: false });
  await app.register(multipart);
  await app.register(rateLimit, { global: true, max: 300, timeWindow: '1 minute' });
  app.decorate('prisma', db.prisma as never);
  app.decorate('authenticate', async (_request: unknown, reply: FastifyReply) => reply.code(401).send({ success: false }));
  const packs = new StickerPacks({ prisma: db.prisma, files: { save: async () => '', remove: async () => {} } as never, official: () => index });
  await app.register(stickerPacksRoutes, { prefix: '/sticker-packs', packs, index, aliases: readStickerPackAliases(TABLE) });
  await app.ready();
  return app;
}

describe('GET /sticker-packs/aliases (#23999)', () => {
  it('sert la table dans l’enveloppe commune, sans authentification, sous l’empreinte du fichier', async () => {
    const app = await buildApp();
    const response = await app.inject({ method: 'GET', url: '/sticker-packs/aliases' });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      success: true,
      data: {
        version: 1,
        publisher: 'meeshy',
        packs: { 'meeshy-fait-main': { dir: 'fait-main', successors: ['amour', 'humour'] } },
        items: { 'fait-main.coeur': 'amour/coeur' },
      },
    });
    expect(response.headers['content-type']).toContain('application/json');
    expect(response.headers.etag).toBe(`"${createHash('sha256').update(TABLE).digest('hex')}"`);
    expect(response.headers['cache-control']).toBe(STICKER_PACK_ALIASES_CACHE_CONTROL);
    await app.close();
  });

  it('rend 304 sans corps à qui présente l’empreinte', async () => {
    const app = await buildApp();
    const first = await app.inject({ method: 'GET', url: '/sticker-packs/aliases' });
    const again = await app.inject({ method: 'GET', url: '/sticker-packs/aliases', headers: { 'if-none-match': String(first.headers.etag) } });

    expect(again.statusCode).toBe(304);
    expect(again.body).toBe('');
    await app.close();
  });

  it('« aliases » est un segment d’adresse : aucun pack ne peut le prendre', () => {
    expect(isReservedPackSlug('sticker', 'aliases', {})).toBe(true);
  });
});

describe('la table du dépôt', () => {
  it('se lit, et traduit les anciens packs du catalogue', () => {
    const served = loadStickerPackAliases();

    expect(served.table.packs['meeshy-fait-main']?.successors.length).toBeGreaterThan(5);
    expect(served.table.items['fait-main.combo-fiche-0']).toBe('humour/combo-fiche-0');
  });

  it('absente ou illisible, se lit vide sans faire tomber le démarrage', () => {
    expect(loadStickerPackAliases(['/nulle/part']).table.packs).toEqual({});
    expect(readStickerPackAliases(Buffer.from('{pas du json')).table.items).toEqual({});
  });
});

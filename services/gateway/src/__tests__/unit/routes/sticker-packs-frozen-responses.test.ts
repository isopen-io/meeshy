/**
 * Les réponses de `/sticker-packs` FIGÉES À L'OCTET (LP0, #10148).
 *
 * Le moteur des packs se généralise pour servir les cadres par le même code ;
 * les anciens clients (web, iOS) décodent ces réponses depuis #9141 et ne
 * doivent rien voir changer. Ce témoin fige donc, AVANT toute ligne de moteur,
 * ce qui part réellement sur le fil : statut, `content-type`, `cache-control`
 * et le CORPS tel que le vrai sérialiseur (fast-json-stringify, schémas de
 * réponse de la route) le rend — refus du schéma de paramètre compris, par le
 * VRAI producteur des refus de schéma (`schemaValidationErrorResponse`),
 * monté comme `server.ts` le monte.
 *
 * La fixture `__fixtures__/sticker-packs-frozen-responses.json` a été produite
 * par le code d'AVANT LP0 (`UPDATE_FROZEN_PACK_RESPONSES=1`), et ne se
 * régénère jamais pour faire passer un changement : un écart est un contrat
 * servi qui bouge.
 *
 * Seul AJOUT admis depuis : l'éditeur de chaque pack (`publisher`, #16274),
 * champ additif qu'un ancien client ignore. Il est retiré du corps avant la
 * comparaison — tout le reste reste figé à l'octet — et sa présence est
 * vérifiée à part.
 *
 * Le registre OFFICIEL des packs de stickers (#23143, #23144) ne réécrit
 * aucune de ces réponses : ses versions passent par deux routes NOUVELLES
 * (`/:slug/revisions/:rev`, `/installed/revisions`). Le même échange, rejoué
 * avec un registre officiel qui sert des versions — dont une qui porte le slug
 * d'un intégré —, rend le même fichier figé. Les versions PUBLIÉES des packs
 * de tiers (#23143), lues en base après le registre officiel, non plus : un
 * pack de tiers qui a publié deux versions sert la même boutique, le même
 * détail, les mêmes installés.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import Fastify, { type FastifyRequest, type InjectOptions } from 'fastify';
import multipart from '@fastify/multipart';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() }), error: jest.fn() },
}));

import { stickerPacksRoutes, type StickerPacksRoutesOptions } from '../../../routes/sticker-packs';
import { buildPackIndex } from '../../../services/packs/PackIndex';
import { StickerPacks } from '../../../services/stickers/StickerPacks';
import {
  communityStickerPackRevisions,
  layeredStickerPackRevisions,
  officialStickerPackRevisions,
  readStickerPackRevisionFile,
  type CommunityStickerPackRevisionsDb,
} from '../../../services/stickers/StickerPackRevisions';
import { schemaValidationErrorResponse } from '../../../utils/schema-validation-error';
import { memoryPrisma } from './sticker-packs.harness';
import { revisionTable, sha256Hex, type RevisionRow } from '../services/packs/sticker-pack-publication.fakes';
import { shelve, stickerManifestBytes, stickerRegistryEntry, type MemoryStore } from '../services/packs/sticker-pack-revisions.fixtures';

const FIXTURE = join(__dirname, '__fixtures__', 'sticker-packs-frozen-responses.json');

const ALICE = '68b0000000000000000000a1';
const BOB = '68b0000000000000000000b2';

type Who = { readonly userId: string; readonly anonymous?: boolean };

type OfficialRegistry = Pick<StickerPacksRoutesOptions, 'index' | 'revisions'>;

/** Un registre officiel qui sert des versions : un pack neuf, et un pack qui porte le slug d'un intégré. */
function officialRegistry(): OfficialRegistry {
  const store: MemoryStore = new Map();
  const coucou = shelve(store, stickerManifestBytes({ pack: 'coucou', rev: 2 }));
  const mee = shelve(store, stickerManifestBytes({ pack: 'mee', rev: 1, name: 'Mee' }));
  const index = buildPackIndex({
    registries: [[stickerRegistryEntry('mee', 1, mee, { origin: 'builtin', removable: false }), stickerRegistryEntry('coucou', 2, coucou, { order: 1 })]],
    retained: [],
    stickerManifest: (ref) => readStickerPackRevisionFile(store.get(ref.src) ?? null, ref),
  });
  return { index, revisions: officialStickerPackRevisions({ shelf: index, read: async (ref) => store.get(ref.src) ?? null }) };
}

/** Une version publiée du pack de tiers `chats-de-paris`, telle que la base la garde. */
const publishedRevision = (rev: number, packId: string): RevisionRow => {
  const bytes = stickerManifestBytes({ pack: 'chats-de-paris', rev, name: 'Chats de Paris' });
  return {
    id: `68d00000000000000000000${rev}`,
    slug: 'chats-de-paris',
    rev,
    packId,
    submitterId: ALICE,
    manifestJson: bytes.toString('utf8'),
    sha256: sha256Hex(bytes),
    bytes: bytes.length,
    publishedAt: new Date('2026-12-11T08:00:00.000Z'),
  };
};

/** Le registre officiel, PUIS la base : `chats-de-paris`, pack de tiers installé par Alice, a publié deux versions. */
function officialThenCommunity(): OfficialRegistry {
  const official = officialRegistry();
  const table = revisionTable([publishedRevision(1, '68b0000000000000000000e1'), publishedRevision(2, '68b0000000000000000000f1')]);
  const shelf = official.index;
  if (shelf === undefined || official.revisions === undefined) throw new Error('registre officiel absent');
  return {
    index: shelf,
    revisions: layeredStickerPackRevisions({ shelf, official: official.revisions, community: communityStickerPackRevisions({ prisma: table as unknown as CommunityStickerPackRevisionsDb }) }),
  };
}

async function buildApp(official: OfficialRegistry = {}) {
  const db = memoryPrisma();
  const at = new Date('2026-10-01T08:00:00.000Z');
  db.profiles.push({ id: '68e0000000000000000000a1', userId: ALICE, slug: 'studio-minou', displayName: 'Studio Minou', nameKey: 'studiominou', verifiedAt: null, verifiedBy: null, createdAt: at });
  db.packs.push({
    id: '68b0000000000000000000f1',
    slug: 'chats-de-paris',
    name: 'Chats de Paris',
    description: 'Des chats qui flânent sur les quais.',
    author: 'Studio Minou',
    submitterId: ALICE,
    status: 'approved',
    reviewNote: 'Superbe',
    installCount: 4,
    createdAt: at,
  });
  db.items.push(
    { id: 'i1', packId: '68b0000000000000000000f1', key: 'bonjour', title: 'Bonjour', emoji: '👋', kind: 'static', mimeType: 'image/png', filePath: 'sticker-packs/f1/bonjour.png', width: 512, height: 512, zones: null, position: 0 },
    {
      id: 'i2',
      packId: '68b0000000000000000000f1',
      key: 'bravo',
      title: 'Bravo',
      emoji: '🎉',
      kind: 'instant',
      mimeType: 'image/webp',
      filePath: 'sticker-packs/f1/bravo.webp',
      width: 512,
      height: 480,
      zones: [{ slot: 'prenom', label: 'Prénom', box: { x: 40, y: 400, width: 432, height: 90 }, defaultText: 'Léa', maxLength: 14, maxLines: 1, minFontSize: 14, maxFontSize: 64, color: '#ffffff', weight: 'black', align: 'center' }],
      position: 1,
    },
  );
  db.choices.push(
    { id: 'c1', userId: ALICE, packSlug: 'meo', installedAt: null, updatedAt: at },
    { id: 'c2', userId: ALICE, packSlug: 'chats-de-paris', installedAt: at, updatedAt: new Date('2026-10-02T08:00:00.000Z') },
    { id: 'c3', userId: ALICE, packSlug: 'glory-frame.afrique', installedAt: at, updatedAt: new Date('2026-10-03T08:00:00.000Z') },
  );

  let who: Who = { userId: ALICE };
  const app = Fastify({ logger: false });
  await app.register(multipart);
  app.setErrorHandler(async (error, _request, reply) => {
    const refusal = schemaValidationErrorResponse(error);
    if (!refusal) throw error;
    const { statusCode, ...body } = refusal;
    return reply.code(statusCode).send(body);
  });
  app.decorate('prisma', db.prisma as never);
  app.decorate('authenticate', async (request: FastifyRequest) => {
    (request as unknown as Record<string, unknown>).authContext = who.anonymous
      ? { type: 'anonymous', isAuthenticated: true, isAnonymous: true, userId: 'p1', participantId: 'p1' }
      : { type: 'user', isAuthenticated: true, isAnonymous: false, userId: who.userId, registeredUser: { id: who.userId, role: 'USER' } };
  });
  const files = { write: async () => undefined, remove: async () => undefined };
  await app.register(stickerPacksRoutes, { packs: new StickerPacks({ prisma: db.prisma, files, now: () => new Date('2026-10-04T08:00:00.000Z') }), ...official });
  await app.ready();
  return { app, as: (next: Who) => void (who = next) };
}

type Exchange = { readonly name: string; readonly who: Who; readonly request: InjectOptions };

/** L'ordre compte : les écritures (PUT, DELETE) viennent après les lectures qu'elles changeraient. */
const EXCHANGES: readonly Exchange[] = [
  { name: 'GET / — la boutique, un intégré retiré, un tiers installé', who: { userId: ALICE }, request: { method: 'GET', url: '/' } },
  { name: 'GET /installed — jamais une clé glory-frame.*', who: { userId: ALICE }, request: { method: 'GET', url: '/installed' } },
  { name: 'GET /:slug — tiers publié, vu par un autre', who: { userId: BOB }, request: { method: 'GET', url: '/chats-de-paris' } },
  { name: 'GET /:slug — tiers publié, vu par son auteur', who: { userId: ALICE }, request: { method: 'GET', url: '/chats-de-paris' } },
  { name: 'GET /:slug — intégré', who: { userId: ALICE }, request: { method: 'GET', url: '/mee' } },
  { name: 'GET /:slug — inconnu', who: { userId: ALICE }, request: { method: 'GET', url: '/inconnu' } },
  { name: 'GET /:slug — clé de cadre, refus du schéma', who: { userId: ALICE }, request: { method: 'GET', url: '/glory-frame.afrique' } },
  { name: 'PUT /:slug/install — clé de cadre, refus du schéma', who: { userId: ALICE }, request: { method: 'PUT', url: '/glory-frame.afrique/install' } },
  { name: 'DELETE /:slug/install — clé de cadre, refus du schéma', who: { userId: ALICE }, request: { method: 'DELETE', url: '/glory-frame.afrique/install' } },
  { name: 'GET / — invité d’un lien', who: { userId: 'p1', anonymous: true }, request: { method: 'GET', url: '/' } },
  { name: 'PUT /:slug/install — tiers', who: { userId: BOB }, request: { method: 'PUT', url: '/chats-de-paris/install' } },
  { name: 'PUT /:slug/install — inconnu', who: { userId: BOB }, request: { method: 'PUT', url: '/inconnu/install' } },
  { name: 'DELETE /:slug/install — intégré', who: { userId: BOB }, request: { method: 'DELETE', url: '/mee-et-meo/install' } },
];

/** Le corps sans `publisher` (#16274) : l'ancien contrat, octet pour octet. */
const withoutPublisher = (body: string): string => {
  const strip = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(strip);
    if (value === null || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'publisher').map(([key, inner]) => [key, strip(inner)]));
  };
  try {
    return JSON.stringify(strip(JSON.parse(body)));
  } catch {
    return body;
  }
};

async function served(official: OfficialRegistry = {}) {
  const { app, as } = await buildApp(official);
  const out: Record<string, { status: number; contentType: unknown; cacheControl: unknown; body: string }> = {};
  for (const exchange of EXCHANGES) {
    as(exchange.who);
    const res = await app.inject(exchange.request);
    out[exchange.name] = { status: res.statusCode, contentType: res.headers['content-type'], cacheControl: res.headers['cache-control'] ?? null, body: res.body };
  }
  await app.close();
  return out;
}

describe('/sticker-packs — les réponses servies, figées à l’octet', () => {
  it('rend exactement ce que rendait le code d’avant le moteur de packs', async () => {
    const actual = await served();
    if (process.env.UPDATE_FROZEN_PACK_RESPONSES === '1') writeFileSync(FIXTURE, `${JSON.stringify(actual, null, 2)}\n`);
    const frozen = JSON.parse(readFileSync(FIXTURE, 'utf8')) as typeof actual;
    expect(Object.keys(actual)).toEqual(Object.keys(frozen));
    for (const name of Object.keys(frozen)) expect({ name, ...actual[name], body: withoutPublisher(actual[name].body) }).toEqual({ name, ...frozen[name] });
  });

  it('ajoute l’éditeur de chaque pack : Meeshy pour un intégré, l’éditeur du proposant pour un tiers — jamais son compte (#16274)', async () => {
    const actual = await served();
    const shop = JSON.parse(actual['GET / — la boutique, un intégré retiré, un tiers installé'].body) as { data: readonly { slug: string; publisher?: unknown }[] };
    expect(shop.data.find((pack) => pack.slug === 'mee')?.publisher).toEqual({ slug: 'meeshy', name: 'Meeshy', verified: true, official: true });
    expect(shop.data.find((pack) => pack.slug === 'chats-de-paris')?.publisher).toEqual({ slug: 'studio-minou', name: 'Studio Minou', verified: false, official: false });
    expect(actual['GET /:slug — tiers publié, vu par un autre'].body).not.toContain(ALICE);
  });

  it('reste figé quand le registre OFFICIEL des stickers sert des versions : elles passent par leurs routes à elles (#23143)', async () => {
    const actual = await served(officialRegistry());
    const frozen = JSON.parse(readFileSync(FIXTURE, 'utf8')) as typeof actual;
    expect(Object.keys(actual)).toEqual(Object.keys(frozen));
    for (const name of Object.keys(frozen)) expect({ name, ...actual[name], body: withoutPublisher(actual[name].body) }).toEqual({ name, ...frozen[name] });

    const { app, as } = await buildApp(officialRegistry());
    as({ userId: ALICE });
    const pairs = await app.inject({ method: 'GET', url: '/installed/revisions' });
    expect(pairs.json()).toEqual({ success: true, data: { revisions: [{ slug: 'mee', rev: 1 }, { slug: 'coucou', rev: 2 }] } });
    await app.close();
  });

  it('reste figé quand la base sert les versions PUBLIÉES d’un pack de tiers, lues après le registre officiel (#23143)', async () => {
    const actual = await served(officialThenCommunity());
    const frozen = JSON.parse(readFileSync(FIXTURE, 'utf8')) as typeof actual;
    expect(Object.keys(actual)).toEqual(Object.keys(frozen));
    for (const name of Object.keys(frozen)) expect({ name, ...actual[name], body: withoutPublisher(actual[name].body) }).toEqual({ name, ...frozen[name] });

    const { app, as } = await buildApp(officialThenCommunity());
    as({ userId: ALICE });
    const pairs = await app.inject({ method: 'GET', url: '/installed/revisions' });
    expect(pairs.json()).toEqual({ success: true, data: { revisions: [{ slug: 'mee', rev: 1 }, { slug: 'coucou', rev: 2 }, { slug: 'chats-de-paris', rev: 2 }] } });
    expect((await app.inject({ method: 'GET', url: '/chats-de-paris/revisions/1' })).statusCode).toBe(200);
    await app.close();
  });

  it('ne sert jamais une clé glory-frame.* à la boutique des stickers', async () => {
    const actual = await served();
    for (const name of ['GET / — la boutique, un intégré retiré, un tiers installé', 'GET /installed — jamais une clé glory-frame.*']) {
      expect(actual[name].body).not.toContain('glory-frame');
    }
  });
});

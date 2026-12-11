/**
 * `POST /api/v1/stickers/legacy-identities` (#23142, GL) — la migration UNIQUE des favoris et des récents d'un
 * client : des identités héritées traduites en références, traversées par le VRAI sérialiseur. La traduction
 * elle-même a ses témoins dans `legacyStickerIdentity.test.ts` ; ici, la porte : qui appelle, combien de clés,
 * et ce qui sort sur le fil.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() }), error: jest.fn() },
}));

import { MEESHY_PUBLISHER } from '@meeshy/shared/types/pack-publisher';
import { stickersRoutes } from '../../../routes/stickers';
import { StickerLibrary } from '../../../services/stickers/StickerLibrary';
import type { LegacyStickerIdentityDeps } from '../../../services/stickers/legacyStickerIdentity';
import { memoryStickerDb, memoryStickerFiles } from '../../../services/stickers/__tests__/stickerLibraryMemoryDb';

const ALICE = '68b0000000000000000000a1';
const BOB = '68b0000000000000000000b2';
const ROW = '68b00000000000000000aa01';
const PUBLIC_ID = '0123456789abcdef0123456789abcdef';

type Caller = { readonly userId: string } | { readonly unauthenticated: true };

const legacyIdentities: LegacyStickerIdentityDeps = {
  revisions: {
    current: async (slug) =>
      slug === 'mee-et-meo'
        ? {
            manifest: {
              pack: 'mee-et-meo', rev: 4, publisher: MEESHY_PUBLISHER, names: { fr: { name: 'Mee & Meo', description: 'Mee & Meo' } },
              categories: [], combinations: [],
              items: [{ key: 'duo-a-bientot', titles: { fr: 'À bientôt' }, alt: '👋', meaning: { keywords: {} }, variants: [{ lang: '*', format: 'lottie', sha256: 'ab'.repeat(32), bytes: 6144 }], zones: [] }],
            },
            bytes: Buffer.from('{}'),
            sha256: 'cd'.repeat(32),
          }
        : null,
  },
  findOwnedStickers: async (ownerId, rowIds) =>
    new Map(ownerId === ALICE && rowIds.includes(ROW) ? [[ROW, { publicId: PUBLIC_ID, description: null }]] : []),
};

async function buildApp() {
  const db = memoryStickerDb();
  const caller: { current: Caller } = { current: { userId: ALICE } };
  const app: FastifyInstance = Fastify({ logger: false });
  app.decorate('prisma', db.prisma as never);
  app.decorate('authenticate', async (request: FastifyRequest, reply: FastifyReply) => {
    const who = caller.current;
    if ('unauthenticated' in who) return reply.code(401).send({ success: false, error: 'Authentication required', code: 'UNAUTHORIZED' });
    (request as unknown as Record<string, unknown>).authContext = {
      type: 'user', isAuthenticated: true, isAnonymous: false, userId: who.userId, registeredUser: { id: who.userId, role: 'USER' },
    };
  });
  await app.register(stickersRoutes, { library: new StickerLibrary({ prisma: db.prisma, files: memoryStickerFiles().files }), legacyIdentities });
  await app.ready();
  return { app, as: (who: Caller) => void (caller.current = who) };
}

const translate = (app: FastifyInstance, identities: unknown) => app.inject({ method: 'POST', url: '/legacy-identities', payload: { identities } });

describe('POST /stickers/legacy-identities', () => {
  it('rend une référence par clé, dans leur ordre, null pour l’inconnu, sans cache partagé', async () => {
    const { app } = await buildApp();

    const response = await translate(app, ['mee:duo-a-bientot', 'mee:inconnu', 'emoji:👋', `library:${ROW}`]);

    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(response.json()).toEqual({
      success: true,
      data: {
        refs: [
          { kind: 'pack', pack: 'mee-et-meo', rev: 4, key: 'duo-a-bientot', alt: '👋' },
          null,
          { kind: 'emoji', key: '1f44b' },
          { kind: 'user', id: PUBLIC_ID, alt: '🖼️' },
        ],
      },
    });
  });

  it('le sticker de bibliothèque d’un autre compte rend null', async () => {
    const { app, as } = await buildApp();
    as({ userId: BOB });

    const response = await translate(app, [`library:${ROW}`]);

    expect(response.json()).toEqual({ success: true, data: { refs: [null] } });
  });

  it('une clé trop longue rend null à sa place, sans faire refuser le lot', async () => {
    const { app } = await buildApp();

    const response = await translate(app, [`emoji:${'x'.repeat(400)}`, 'emoji:👋']);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ success: true, data: { refs: [null, { kind: 'emoji', key: '1f44b' }] } });
  });

  it('refuse plus de deux cents clés', async () => {
    const { app } = await buildApp();

    const response = await translate(app, Array.from({ length: 201 }, () => 'emoji:👋'));

    expect(response.statusCode).toBe(400);
  });

  it('exige une session', async () => {
    const { app, as } = await buildApp();
    as({ unauthenticated: true });

    expect((await translate(app, ['emoji:👋'])).statusCode).toBe(401);
  });
});

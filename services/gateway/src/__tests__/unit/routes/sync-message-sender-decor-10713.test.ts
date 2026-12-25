/**
 * #10713 — le contour ÉQUIPÉ de l'AUTEUR voyage aussi par le rattrapage
 * `/sync` (reconnexion, démarrage à froid) : `sender.profileDecor.avatarRing`,
 * la même forme que la liste et `message:new`. Le `select` de la collection
 * `messages` charge l'utilisateur imbriqué par `messageSenderUserSelect`,
 * SANS `equippedAvatarRing`, et le schéma de réponse ne déclare pas
 * `profileDecor` sur l'expéditeur : un client rattrapé perd le contour que
 * la liste venait de recevoir. Charge ADDITIVE : sans contour, sans compte,
 * ou contour sorti du registre ⇒ aucune clé. La colonne brute ne part jamais.
 *
 * Témoin par la route et le vrai contrat de fil (fast-json-stringify) :
 * composer sans déclarer au schéma ne servirait rien.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';

const USER_ID = '507f1f77bcf86cd799439000';
const READER_PARTICIPANT_ID = '507f1f77bcf86cd799439bbb';

type TestAuthContext = { userId?: string; type?: 'user' | 'anonymous'; participantId?: string };

let mockAuthContext: TestAuthContext = { userId: USER_ID, type: 'user' };

jest.mock('../../../middleware/auth', () => ({
  createUnifiedAuthMiddleware: () => async (req: FastifyRequest) => {
    (req as unknown as { authContext: TestAuthContext }).authContext = mockAuthContext;
  },
}));

import { syncRoutes } from '../../../routes/sync';

type PrismaStub = {
  participant: { findMany: jest.Mock };
  message: { findMany: jest.Mock };
  conversationShareLink: { findMany: jest.Mock };
  userEventSeq: { findUnique: jest.Mock };
  userMessageDeletion: { findMany: jest.Mock };
  userConversationPreferences: { findMany: jest.Mock };
};

function makePrisma(over: Partial<Record<string, unknown>> = {}): PrismaStub {
  return {
    participant: { findMany: jest.fn<any>().mockResolvedValue([{ conversationId: 'c1' }]) },
    message: { findMany: jest.fn<any>().mockResolvedValue([]) },
    conversationShareLink: { findMany: jest.fn<any>().mockResolvedValue([]) },
    userEventSeq: { findUnique: jest.fn<any>().mockResolvedValue(null) },
    userMessageDeletion: { findMany: jest.fn<any>().mockResolvedValue([]) },
    userConversationPreferences: { findMany: jest.fn<any>().mockResolvedValue([]) },
    ...over,
  } as PrismaStub;
}

async function buildApp(prisma: PrismaStub): Promise<FastifyInstance> {
  mockAuthContext = { userId: USER_ID, type: 'user' };
  const app = Fastify({ logger: false });
  app.decorate('prisma', prisma as never);
  await app.register(syncRoutes);
  await app.ready();
  return app;
}

const SINCE = '2026-07-01T00:00:00.000Z';

/** Répond par CONTENU de `where`, jamais par ordre d'appel. */
const messageStoreByWhere = (changed: unknown[], deleted: unknown[]) =>
  jest.fn<any>().mockImplementation((args: any) => {
    const where = args?.where ?? {};
    if (where.deletedAt && typeof where.deletedAt === 'object') return Promise.resolve(deleted);
    return Promise.resolve(where.id?.in ? [] : changed);
  });

/**
 * La ligne que rend `prisma.message.findMany` sous `syncMessageSelect` —
 * `sender.user` porte la colonne équipée quand le témoin la pose.
 */
const syncMessageRow = (equippedAvatarRing: string | null | undefined, withAccount = true) => ({
  id: 'm-decor-1',
  conversationId: 'c1',
  senderId: 'p-sender',
  content: 'bonjour',
  clientMessageId: 'cid_9f1c',
  originalLanguage: 'fr',
  translations: null,
  messageType: 'text',
  messageSource: 'user',
  origin: null,
  metadata: null,
  isEdited: false,
  editedAt: null,
  replyToId: null,
  reactionSummary: null,
  reactionCount: 0,
  validatedMentions: [],
  createdAt: new Date('2026-07-02T10:00:00.000Z'),
  updatedAt: new Date('2026-07-02T10:00:00.000Z'),
  attachments: [],
  sender: {
    id: 'p-sender',
    userId: withAccount ? 'u-sender' : null,
    displayName: 'Emetteur',
    avatar: null,
    type: withAccount ? 'user' : 'anonymous',
    role: 'member',
    language: 'fr',
    user: withAccount
      ? { id: 'u-sender', username: 'emetteur', displayName: 'Emetteur', avatar: null, ...(equippedAvatarRing === undefined ? {} : { equippedAvatarRing }) }
      : null,
  },
});

const readerMembership = () => ({
  id: READER_PARTICIPANT_ID,
  conversationId: 'c1',
  joinedAt: new Date('2026-06-15T00:00:00Z'),
  shareLinkId: null,
  permissions: null,
  anonymousSession: null,
});

async function fetchSyncPage(equippedAvatarRing: string | null | undefined, withAccount = true) {
  const prisma = makePrisma();
  prisma.participant.findMany = jest.fn<any>().mockResolvedValue([readerMembership()]);
  prisma.message.findMany = messageStoreByWhere([syncMessageRow(equippedAvatarRing, withAccount)], []);
  const app = await buildApp(prisma);
  const res = await app.inject({ method: 'GET', url: `/sync?since=${SINCE}&collections=messages` });
  await app.close();
  expect(res.statusCode).toBe(200);
  return { body: JSON.parse(res.body), prisma };
}

describe('#10713 — /sync messages sert le contour de l’auteur', () => {
  it('sert `sender.profileDecor.avatarRing` résolu au registre, jamais la colonne brute', async () => {
    const { body } = await fetchSyncPage('contours-essentiels/perle');
    const [served] = body.data.collections.messages.added;

    expect(served.sender.profileDecor).toEqual({
      avatarRing: { pack: 'contours-essentiels', item: 'perle', origin: 'builtin', contract: null },
    });
    expect(JSON.stringify(served)).not.toContain('equippedAvatarRing');
  });

  it('demande `equippedAvatarRing` au chargement de l’expéditeur', async () => {
    const { prisma } = await fetchSyncPage('contours-essentiels/perle');

    const pageCall = prisma.message.findMany.mock.calls.find(
      (call: any[]) => call[0]?.select?.sender?.select?.user?.select,
    );
    expect(pageCall).toBeDefined();
    expect(JSON.stringify(pageCall![0].select.sender.select.user.select)).toContain('"equippedAvatarRing":true');
  });

  it('sans contour équipé, aucune clé — l’avatar d’avant, sans erreur', async () => {
    const { body } = await fetchSyncPage(null);
    const [served] = body.data.collections.messages.added;

    expect(served.sender).not.toHaveProperty('profileDecor');
  });

  it('un auteur sans compte ne porte aucun décor', async () => {
    const { body } = await fetchSyncPage(undefined, false);
    const [served] = body.data.collections.messages.added;

    expect(served.sender).not.toHaveProperty('profileDecor');
  });
});

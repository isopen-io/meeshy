/**
 * `GET /conversations/:id/stats` (#19572) — **le classement des participants
 * sert un NOM, jamais un identifiant brut**.
 *
 * Le schéma de réponse déclarait `name`, le handler n'ajoutait que `username`,
 * `displayName` et `avatar`. Et la clé de `participantStats` d'un anonyme est un
 * `Participant.id` (`sender.userId || senderId`), que la résolution par
 * `user.findMany` ne trouve jamais. iOS et Android décodent SEULEMENT `name` et
 * affichent `name ?? userId` : chaque ligne « Participants » montrait un
 * ObjectId de 24 caractères. Le web lit `displayName ?? username ?? name ?? ''` :
 * un anonyme y apparaissait avec un nom vide.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import Fastify, { type FastifyRequest } from 'fastify';

const mockResolveConversationId = jest.fn<any>();
jest.mock('../../../../utils/conversation-id-cache', () => ({
  resolveConversationId: (...args: unknown[]) => mockResolveConversationId(...args),
}));

const mockCanAccessConversation = jest.fn<any>();
jest.mock('../../../../routes/conversations/utils/access-control', () => ({
  ...(jest.requireActual('../../../../routes/conversations/utils/access-control') as Record<string, unknown>),
  canAccessConversation: (...args: unknown[]) => mockCanAccessConversation(...args),
}));

import { registerStatsRoutes } from '../../../../routes/conversations/stats';
import { conversationMessageStatsService } from '../../../../services/ConversationMessageStatsService';

const USER_ID = '507f1f77bcf86cd799439011';
const CONV_ID = '507f1f77bcf86cd799439022';
const REGISTERED = '507f1f77bcf86cd799439033';
const ANONYMOUS_PARTICIPANT = '507f1f77bcf86cd799439044';
const DELETED_ACCOUNT = '507f1f77bcf86cd799439055';

const entry = (messageCount: number) => ({
  messageCount,
  wordCount: messageCount * 3,
  characterCount: messageCount * 12,
  imageCount: 0,
  audioCount: 0,
  videoCount: 0,
  firstMessageAt: '2026-11-08T10:00:00.000Z',
  lastMessageAt: '2026-11-08T11:00:00.000Z',
});

function makePrisma({ registered = { username: 'alix', displayName: 'Alix' } as { username: string; displayName: string | null } } = {}) {
  const participantFindMany = jest.fn<any>().mockImplementation(async (args: any) => {
    const wanted: string[] = [
      ...(args?.where?.OR ?? []).flatMap((c: any) => c?.id?.in ?? c?.userId?.in ?? []),
      ...(args?.where?.id?.in ?? []),
    ];
    return [
      {
        id: ANONYMOUS_PARTICIPANT,
        userId: null,
        displayName: 'Invité Zoé',
        avatar: null,
        anonymousSession: { profile: { firstName: 'Zoé', lastName: 'Martin' } },
      },
      {
        id: '507f1f77bcf86cd7994390aa',
        userId: DELETED_ACCOUNT,
        displayName: 'Ancien membre',
        avatar: null,
        anonymousSession: null,
      },
    ].filter((p) => wanted.includes(p.id) || (p.userId !== null && wanted.includes(p.userId)));
  });
  return {
    participantFindMany,
    prisma: {
      participant: {
        // Une ligne ACTIVE du lecteur, sans lien ni plancher : la porte ne se ferme pas.
        findFirst: jest.fn<any>().mockResolvedValue({ id: 'participant-reader', role: 'member', joinedAt: new Date('2026-01-01T00:00:00.000Z') }),
        findMany: participantFindMany,
      },
      conversation: { findUnique: jest.fn<any>().mockResolvedValue({ encryptionMode: null }) },
      conversationShareLink: { findUnique: jest.fn<any>(), findMany: jest.fn<any>().mockResolvedValue([]) },
      userConversationPreferences: { findFirst: jest.fn<any>().mockResolvedValue(null) },
      userMessageDeletion: { findMany: jest.fn<any>().mockResolvedValue([]) },
      conversationMessageStats: {
        findUnique: jest.fn<any>().mockResolvedValue({
          conversationId: CONV_ID,
          totalMessages: 6,
          totalWords: 18,
          totalCharacters: 72,
          textMessages: 6,
          imageCount: 0,
          audioCount: 0,
          videoCount: 0,
          fileCount: 0,
          locationCount: 0,
          linkCount: 0,
          participantStats: {
            [REGISTERED]: entry(3),
            [ANONYMOUS_PARTICIPANT]: entry(2),
            [DELETED_ACCOUNT]: entry(1),
          },
          dailyActivity: { '2026-11-08': 6 },
          hourlyDistribution: { '10': 6 },
          languageDistribution: { fr: 6 },
          updatedAt: new Date('2026-11-08T11:00:00.000Z'),
        }),
      },
      user: {
        findMany: jest.fn<any>().mockImplementation(async (args: any) =>
          (args?.where?.id?.in ?? []).includes(REGISTERED)
            ? [{ id: REGISTERED, ...registered, avatar: null }]
            : [],
        ),
      },
    },
  };
}

async function statsOf(prisma: unknown) {
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  registerStatsRoutes(app, prisma as never, (async (req: FastifyRequest) => {
    (req as any).authContext = { type: 'user', isAuthenticated: true, isAnonymous: false, userId: USER_ID };
  }) as never);
  await app.ready();
  try {
    conversationMessageStatsService.invalidate(CONV_ID);
    const res = await app.inject({ method: 'GET', url: `/conversations/${CONV_ID}/stats` });
    expect(res.statusCode).toBe(200);
    return res.json().data.participantStats as Array<Record<string, unknown>>;
  } finally {
    await app.close();
  }
}

const byId = (rows: Array<Record<string, unknown>>, userId: string) => rows.find((row) => row.userId === userId);

describe('le classement des participants sert un nom (#19572)', () => {
  beforeEach(() => {
    mockResolveConversationId.mockResolvedValue(CONV_ID);
    mockCanAccessConversation.mockResolvedValue(true);
  });

  it('un inscrit reçoit son displayName en `name`', async () => {
    const { prisma } = makePrisma();
    expect(byId(await statsOf(prisma), REGISTERED)?.name).toBe('Alix');
  });

  it('un inscrit sans displayName reçoit son username', async () => {
    const { prisma } = makePrisma({ registered: { username: 'alix', displayName: null } });
    expect(byId(await statsOf(prisma), REGISTERED)?.name).toBe('alix');
  });

  it('un anonyme (clé = Participant.id) reçoit le nom qu’il a donné, résolu depuis la table Participant', async () => {
    const { prisma, participantFindMany } = makePrisma();
    const rows = await statsOf(prisma);
    expect(byId(rows, ANONYMOUS_PARTICIPANT)?.name).toBe('Zoé Martin');
    const [args] = participantFindMany.mock.calls[0] as [{ where: Record<string, unknown> }];
    expect(JSON.stringify(args.where)).toContain(ANONYMOUS_PARTICIPANT);
    expect(args.where).toMatchObject({ conversationId: CONV_ID });
  });

  it('un compte disparu retombe sur la ligne Participant de la conversation', async () => {
    const { prisma } = makePrisma();
    expect(byId(await statsOf(prisma), DELETED_ACCOUNT)?.name).toBe('Ancien membre');
  });

  it('AUCUNE entrée ne sort sans `name` non vide, et aucun nom n’est un identifiant brut', async () => {
    const { prisma } = makePrisma();
    const rows = await statsOf(prisma);
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(typeof row.name).toBe('string');
      expect((row.name as string).trim()).not.toBe('');
      expect(row.name).not.toMatch(/^[0-9a-f]{24}$/);
    }
  });

  it('une clé introuvable partout reçoit un nom de repli, jamais son identifiant', async () => {
    const { prisma } = makePrisma();
    (prisma.participant.findMany as jest.Mock<any>).mockResolvedValue([]);
    const rows = await statsOf(prisma);
    const orphan = byId(rows, ANONYMOUS_PARTICIPANT);
    expect(orphan?.name).toBe('Anonymous User');
    expect(orphan?.userId).toBe(ANONYMOUS_PARTICIPANT);
  });

  /** Rétrocompatible : on AJOUTE des champs, on n'en retire aucun. */
  it('les champs historiques restent servis', async () => {
    const { prisma } = makePrisma();
    const row = byId(await statsOf(prisma), REGISTERED)!;
    expect(row).toMatchObject({
      userId: REGISTERED,
      username: 'alix',
      displayName: 'Alix',
      avatar: null,
      messageCount: 3,
      wordCount: 9,
    });
  });

  it('un registre qui ne porte que des inscrits ne lit pas la table Participant', async () => {
    const { prisma, participantFindMany } = makePrisma();
    (prisma.conversationMessageStats.findUnique as jest.Mock<any>).mockResolvedValue({
      ...(await (prisma.conversationMessageStats.findUnique as jest.Mock<any>)()),
      participantStats: { [REGISTERED]: entry(3) },
    });
    await statsOf(prisma);
    expect(participantFindMany).not.toHaveBeenCalled();
  });
});

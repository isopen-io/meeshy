/**
 * #20991 — ce que le chemin d'une réaction PERD quand une lecture tombe APRÈS
 * l'écriture.
 *
 * Les deux gestionnaires relisaient `message.findUnique({ conversationId })`
 * après l'ACK, mot pour mot la lecture que `_resolveReactor` venait déjà de
 * faire pour borner sa recherche de participant. Cette seconde lecture gouvernait
 * — par son `if (message)` — la diffusion aux pairs connectés ET l'enfilage
 * durable, la seule chose qui atteindra jamais un pair HORS LIGNE. Elle tombait
 * donc en silence : la réaction était persistée, le client ACKé, et le pair hors
 * ligne ne l'apprenait jamais.
 *
 * Ces témoins épinglent les DEUX moitiés de l'issue :
 *  — ce qui est corrigé : une seule lecture par réaction, et l'enfilage survit à
 *    la perte de toute lecture POSTÉRIEURE à l'écriture ;
 *  — ce qui reste dehors, avec sa TAILLE : l'agrégation (`createUpdateEvent`)
 *    gouverne encore diffusion et enfilage, et ce n'est pas un oubli — voir la
 *    note du dernier `describe`.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import { ReactionHandler } from '../ReactionHandler';
import type { Socket } from 'socket.io';
import type { PrismaClient } from '@meeshy/shared/prisma/client';

jest.mock('../../../utils/logger-enhanced', () => {
  const sharedLogger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
  return { enhancedLogger: { child: () => sharedLogger } };
});

jest.mock('../../../middleware/validation', () => ({
  validateSocketEvent: jest.fn((_schema: unknown, data: unknown) => ({ success: true, data })),
}));

jest.mock('../../../services/notifications/reactionNotify', () => ({
  notifyReactionAdded: jest.fn().mockResolvedValue(undefined),
  notifyReactionRemoved: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../../utils/socket-rate-limiter', () => ({
  getSocketRateLimiter: () => ({
    checkLimit: async () => true,
    getRateLimitInfo: () => ({ resetIn: 30000 }),
  }),
  SOCKET_RATE_LIMITS: {
    REACTION_ADD: { maxRequests: 30, windowMs: 60000, keyPrefix: 'socket:reaction:add' },
    REACTION_REMOVE: { maxRequests: 30, windowMs: 60000, keyPrefix: 'socket:reaction:remove' },
    REACTION_SYNC: { maxRequests: 120, windowMs: 60000, keyPrefix: 'socket:reaction:sync' },
  },
}));

const SOCKET_ID = 'socket-abc';
const USER_ID = 'user-123';
const MESSAGE_ID = '507f191e810c19729de860ea';
const CONV_ID = '507f191e810c19729de860eb';
const PARTICIPANT_ID = '507f191e810c19729de860ec';
const OFFLINE_USER = 'user-offline';
const OFFLINE_PARTICIPANT = '507f191e810c19729de860ed';

const flush = () => new Promise(resolve => setImmediate(resolve));

const makeSocket = (): Socket => ({
  id: SOCKET_ID,
  emit: jest.fn<any>(),
  to: jest.fn<any>().mockReturnValue({ emit: jest.fn() }),
}) as unknown as Socket;

/**
 * La lecture du message sert la conversation au PREMIER appel, puis échoue.
 *
 * C'est la panne exacte de #20991 : la résolution (avant l'écriture) passe, la
 * relecture (après l'ACK) tombe. `mode` dit COMMENT elle tombe — une lecture
 * perdue se présente sous les deux formes, et l'ancienne implémentation perdait
 * l'enfilage dans les deux (`throw` ⇒ `catch`, `null` ⇒ `if (message)` faux).
 */
function makeFirstReadOnlyPrisma(mode: 'throw' | 'null') {
  let reads = 0;
  const findUnique = jest.fn<any>().mockImplementation(async () => {
    reads += 1;
    if (reads === 1) return { conversationId: CONV_ID };
    if (mode === 'throw') throw new Error('transient read failure after the write');
    return null;
  });
  return {
    prisma: {
      message: { findUnique },
      participant: {
        findFirst: jest.fn<any>().mockResolvedValue({ id: PARTICIPANT_ID }),
        findMany: jest.fn<any>().mockResolvedValue([
          { id: PARTICIPANT_ID, userId: USER_ID },
          { id: OFFLINE_PARTICIPANT, userId: OFFLINE_USER },
        ]),
      },
      conversation: { findUnique: jest.fn<any>().mockResolvedValue({ id: CONV_ID, identifier: CONV_ID }) },
    } as unknown as PrismaClient,
    findUnique,
  };
}

function buildHandler(prisma: PrismaClient, reactionServiceOverrides: Record<string, unknown> = {}) {
  const deliveryQueue = { enqueue: jest.fn<any>().mockResolvedValue(undefined) };
  const reactionService = {
    addReaction: jest.fn<any>().mockResolvedValue({ reaction: { id: 'reaction-1', emoji: '👍' } }),
    removeReaction: jest.fn<any>().mockResolvedValue(true),
    getMessageReactions: jest.fn<any>().mockResolvedValue([]),
    createUpdateEvent: jest.fn<any>().mockResolvedValue({ messageId: MESSAGE_ID }),
    ...reactionServiceOverrides,
  };
  const connectedUsers = new Map<string, any>([
    [USER_ID, { id: USER_ID, socketId: SOCKET_ID, isAnonymous: false, language: 'en' }],
  ]);
  const handler = new ReactionHandler({
    io: { to: jest.fn<any>().mockReturnValue({ emit: jest.fn() }) } as any,
    prisma,
    notificationService: { sendNotification: jest.fn<any>() } as any,
    reactionService: reactionService as any,
    connectedUsers,
    socketToUser: new Map<string, string>([[SOCKET_ID, USER_ID]]),
    deliveryQueue: deliveryQueue as any,
  });
  return { handler, deliveryQueue, reactionService };
}

describe('#20991 — une réaction ne se relit pas après avoir été écrite', () => {
  it("ne lit le message QU'UNE fois pour un ajout", async () => {
    const { prisma, findUnique } = makeFirstReadOnlyPrisma('null');
    const { handler } = buildHandler(prisma);

    await handler.handleReactionAdd(makeSocket(), { messageId: MESSAGE_ID, emoji: '👍' }, jest.fn());
    await flush();

    expect(findUnique).toHaveBeenCalledTimes(1);
  });

  it("ne lit le message QU'UNE fois pour un retrait", async () => {
    const { prisma, findUnique } = makeFirstReadOnlyPrisma('null');
    const { handler } = buildHandler(prisma);

    await handler.handleReactionRemove(makeSocket(), { messageId: MESSAGE_ID, emoji: '👍' }, jest.fn());
    await flush();

    expect(findUnique).toHaveBeenCalledTimes(1);
  });

  it.each(['throw', 'null'] as const)(
    "enfile pour le pair HORS LIGNE même si toute lecture postérieure à l'écriture %s",
    async (mode) => {
      const { prisma } = makeFirstReadOnlyPrisma(mode);
      const { handler, deliveryQueue } = buildHandler(prisma);

      await handler.handleReactionAdd(makeSocket(), { messageId: MESSAGE_ID, emoji: '👍' }, jest.fn());
      await flush();

      expect(deliveryQueue.enqueue).toHaveBeenCalledTimes(1);
      expect(deliveryQueue.enqueue).toHaveBeenCalledWith(
        OFFLINE_USER,
        expect.objectContaining({ messageId: MESSAGE_ID, conversationId: CONV_ID, eventType: 'reaction-added' })
      );
    }
  );

  it("enfile le retrait pour le pair HORS LIGNE même si la lecture postérieure tombe", async () => {
    const { prisma } = makeFirstReadOnlyPrisma('throw');
    const { handler, deliveryQueue } = buildHandler(prisma);

    await handler.handleReactionRemove(makeSocket(), { messageId: MESSAGE_ID, emoji: '👍' }, jest.fn());
    await flush();

    expect(deliveryQueue.enqueue).toHaveBeenCalledWith(
      OFFLINE_USER,
      expect.objectContaining({ eventType: 'reaction-removed' })
    );
  });
});

describe("#20991 — ce qui reste DEHORS, et sa taille", () => {
  /**
   * L'AGRÉGATION gouverne encore la diffusion et l'enfilage, et c'est DÉLIBÉRÉ.
   *
   * `createUpdateEvent` ne lit pas la conversation : il lit le COMPTE par emoji,
   * et ce compte EST la charge qu'on enfile. Le servir dégradé n'est donc pas
   * « livrer moins », c'est livrer FAUX — le client POSE le total qu'on lui
   * envoie, il ne l'additionne jamais (`withCount`,
   * apps/web/src/lib/api/realtime-message-reactions.ts), donc un total fabriqué
   * s'inscrirait DURABLEMENT chez le destinataire, y compris hors ligne, où rien
   * ne viendra le contredire avant le prochain reaction:sync.
   *
   * On perd donc plutôt que d'écrire faux, et ce témoin dit la TAILLE de ce
   * choix : sur une panne d'agrégation, le pair hors ligne n'apprend rien. Il
   * tombera le jour où quelqu'un fabriquera une charge pour « ne rien perdre » —
   * c'est son office.
   */
  it("ne fabrique AUCUNE charge quand l'agrégation tombe : le pair hors ligne n'apprend rien", async () => {
    const { prisma } = makeFirstReadOnlyPrisma('null');
    const { handler, deliveryQueue } = buildHandler(prisma, {
      createUpdateEvent: jest.fn<any>().mockRejectedValue(new Error('aggregation read timeout')),
    });
    const callback = jest.fn<any>();

    await handler.handleReactionAdd(makeSocket(), { messageId: MESSAGE_ID, emoji: '👍' }, callback);
    await flush();

    expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    expect(deliveryQueue.enqueue).not.toHaveBeenCalled();
  });
});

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

describe("#21061 — la charge n'est pas fabriquée, elle est DÉCLARÉE incomplète", () => {
  /**
   * **Ce bloc a tenu la décision INVERSE, et il est tombé — c'était son
   * office.** #20991 l'avait gelée ainsi : « on perd plutôt que d'écrire faux,
   * et ce témoin dit la TAILLE de ce choix : sur une panne d'agrégation, le
   * pair hors ligne n'apprend rien. Il tombera le jour où quelqu'un fabriquera
   * une charge pour "ne rien perdre" — c'est son office. »
   *
   * Il a bien tombé, et **personne n'a fabriqué de charge** : sa raison était
   * juste sur le cas qu'elle examinait, et elle en supposait un de moins qu'il
   * n'y en a. Le raisonnement gelé était — le client POSE le total qu'on lui
   * envoie (`withCount`), donc un total fabriqué s'inscrit durablement, y
   * compris hors ligne. Vrai, et intact. Mais il n'y avait pas deux termes
   * (« servir faux » / « ne rien servir ») : il y en avait TROIS.
   *
   * Le troisième est d'OMETTRE le champ. L'absence d'`aggregation` est un état
   * déclaré du contrat, et les trois lecteurs la traitent — mesuré avant
   * d'écrire, pas supposé :
   *
   * | client | déclaration | ce qu'un champ absent y fait |
   * |---|---|---|
   * | iOS | `aggregation: ReactionAggregationEvent?` | delta local, aucun calage (`ReactionLedger`) |
   * | Android | `aggregation: ReactionEventAggregation? = null` | idem |
   * | web | la garde l'admet depuis #21061 | **le compte est laissé TEL QUEL** — `withCount` n'est pas appelé |
   *
   * Donc rien ne s'inscrit faux, et l'entrée de file — le SEUL canal d'un pair
   * absent, que rien ne rejoue — survit. La perte, elle, n'était pas
   * réconciliable : `reaction:sync` suppose un pair qui revient DANS le fil.
   *
   * > **Une décision gelée se relit par sa PRÉMISSE, pas par son verdict.**
   * > Celle-ci disait « il faudrait inventer un total » ; le lot qui la retourne
   * > n'invente rien, il retire la nécessité d'inventer. Un témoin de gel a
   * > donc rendu exactement le service qu'il annonçait : il a forcé le
   * > renversement à être DÉLIBÉRÉ et à s'écrire.
   */
  it("enfile sans agrégation plutôt que de ne rien enfiler, et n'invente AUCUN total", async () => {
    const { prisma } = makeFirstReadOnlyPrisma('null');
    const { handler, deliveryQueue } = buildHandler(prisma, {
      createUpdateEvent: jest.fn<any>().mockRejectedValue(new Error('aggregation read timeout')),
    });
    const callback = jest.fn<any>();

    await handler.handleReactionAdd(makeSocket(), { messageId: MESSAGE_ID, emoji: '👍' }, callback);
    await flush();

    expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    expect(deliveryQueue.enqueue).toHaveBeenCalledTimes(1);

    const [, entry] = deliveryQueue.enqueue.mock.calls[0] as [string, Record<string, unknown>];
    const payload = entry.payload as Record<string, unknown>;
    expect(payload).toMatchObject({ messageId: MESSAGE_ID, emoji: '👍', action: 'add' });
    // Le coeur du lot : la clé est ABSENTE, et non posée à une valeur neutre.
    // `participantIds: []` ferait élaguer à iOS toutes les lignes d'autrui.
    expect(Object.prototype.hasOwnProperty.call(payload, 'aggregation')).toBe(false);
  });

  it("enfile le RETRAIT sans agrégation aussi — un seul verbe corrigé laisse l'autre", async () => {
    const { prisma } = makeFirstReadOnlyPrisma('null');
    const { handler, deliveryQueue } = buildHandler(prisma, {
      createUpdateEvent: jest.fn<any>().mockRejectedValue(new Error('aggregation read timeout')),
    });

    await handler.handleReactionRemove(makeSocket(), { messageId: MESSAGE_ID, emoji: '👍' }, jest.fn());
    await flush();

    expect(deliveryQueue.enqueue).toHaveBeenCalledWith(
      OFFLINE_USER,
      expect.objectContaining({ eventType: 'reaction-removed' })
    );
    const [, entry] = deliveryQueue.enqueue.mock.calls[0] as [string, Record<string, unknown>];
    expect(
      Object.prototype.hasOwnProperty.call(entry.payload as Record<string, unknown>, 'aggregation')
    ).toBe(false);
  });

  /**
   * Le chemin NOMINAL n'est pas dégradé par le correctif. Sans ce témoin,
   * « ne jamais inventer d'agrégation » se satisferait en n'en servant jamais
   * aucune — et le compte absolu, qui est tout l'intérêt du champ, aurait
   * disparu sans qu'un seul témoin rougisse.
   */
  it("l'agrégation SERVIE voyage intacte quand la lecture réussit", async () => {
    const aggregation = { emoji: '👍', count: 3, participantIds: [PARTICIPANT_ID, 'p-b', 'p-c'] };
    const { prisma } = makeFirstReadOnlyPrisma('null');
    const { handler, deliveryQueue } = buildHandler(prisma, {
      createUpdateEvent: jest.fn<any>().mockResolvedValue({
        messageId: MESSAGE_ID,
        conversationId: CONV_ID,
        participantId: PARTICIPANT_ID,
        emoji: '👍',
        action: 'add',
        aggregation,
        timestamp: new Date(),
      }),
    });

    await handler.handleReactionAdd(makeSocket(), { messageId: MESSAGE_ID, emoji: '👍' }, jest.fn());
    await flush();

    const [, entry] = deliveryQueue.enqueue.mock.calls[0] as [string, Record<string, unknown>];
    expect((entry.payload as Record<string, unknown>).aggregation).toEqual(aggregation);
  });
});

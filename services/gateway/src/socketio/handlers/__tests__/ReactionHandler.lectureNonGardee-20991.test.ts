/**
 * #20991 — une LECTURE non gardée en amont de l'enfilage durable.
 *
 * La réaction est ÉCRITE, le client a son accusé `success`, puis DEUX lectures
 * se succédaient dans un `try` unique dont le `catch` ne faisait que
 * journaliser : la relecture du message (pour son `conversationId`) et
 * l'agrégation (`createUpdateEvent`). Une panne transitoire de l'une ou l'autre
 * ne perdait pas seulement la diffusion de room — elle perdait **l'entrée de
 * file**, c'est-à-dire le SEUL canal qui atteindra jamais un pair HORS LIGNE,
 * et que rien ne rejoue.
 *
 * Ces témoins portent la propriété que l'issue nomme : **la file survit à la
 * panne de l'agrégation**, et la charge enfilée dit alors « je n'ai pas pu
 * compter » au lieu d'un compte inventé.
 *
 * Patron d'assertion : `deliveryQueue.enqueue`, et non les rooms — c'est
 * l'enfilage qui est l'enjeu (la diffusion est légitimement best-effort), et
 * c'est la seule des deux sorties dont la perte est DÉFINITIVE.
 *
 * @jest-environment node
 */

import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { ReactionHandler } from '../ReactionHandler';
import type { Socket } from 'socket.io';
import type { PrismaClient } from '@meeshy/shared/prisma/client';

jest.mock('@meeshy/shared/types/socketio-events', () => ({
  ...(jest.requireActual('@meeshy/shared/types/socketio-events') as object),
}));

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
    checkLimit: jest.fn<any>().mockResolvedValue(true),
    getRateLimitInfo: jest.fn<any>().mockReturnValue({ resetIn: 30000 }),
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
const OFFLINE_PARTICIPANT = '607f191e810c19729de860f1';

const flush = () => new Promise(resolve => setImmediate(resolve));

function makeSocket(): Socket {
  return {
    id: SOCKET_ID,
    emit: jest.fn<any>(),
    to: jest.fn<any>().mockReturnValue({ emit: jest.fn() }),
  } as unknown as Socket;
}

function makePrisma() {
  return {
    message: { findUnique: jest.fn<any>().mockResolvedValue({ conversationId: CONV_ID }) },
    participant: {
      findFirst: jest.fn<any>().mockResolvedValue({ id: PARTICIPANT_ID }),
      findMany: jest.fn<any>().mockResolvedValue([
        { id: PARTICIPANT_ID, userId: USER_ID },
        { id: OFFLINE_PARTICIPANT, userId: OFFLINE_USER },
      ]),
    },
    conversation: { findUnique: jest.fn<any>().mockResolvedValue({ id: CONV_ID, identifier: CONV_ID }) },
  } as unknown as PrismaClient;
}

function buildHandler(reactionServiceOverrides: Record<string, unknown> = {}) {
  const prisma = makePrisma();
  const deliveryQueue = { enqueue: jest.fn<any>().mockResolvedValue(undefined) } as any;
  const reactionService = {
    addReaction: jest.fn<any>().mockResolvedValue({ reaction: { id: 'reaction-1', emoji: '👍' } }),
    removeReaction: jest.fn<any>().mockResolvedValue(true),
    getMessageReactions: jest.fn<any>().mockResolvedValue([]),
    createUpdateEvent: jest.fn<any>().mockResolvedValue({
      messageId: MESSAGE_ID,
      conversationId: CONV_ID,
      participantId: PARTICIPANT_ID,
      userId: USER_ID,
      emoji: '👍',
      action: 'add',
      aggregation: { emoji: '👍', count: 3, participantIds: [PARTICIPANT_ID, 'p-b', 'p-c'] },
      timestamp: new Date(),
    }),
    ...reactionServiceOverrides,
  };
  const connectedUsers = new Map<string, any>([
    [USER_ID, { id: USER_ID, socketId: SOCKET_ID, isAnonymous: false, language: 'en' }],
  ]);
  const socketToUser = new Map<string, string>([[SOCKET_ID, USER_ID]]);
  const handler = new ReactionHandler({
    io: { to: jest.fn<any>().mockReturnValue({ emit: jest.fn() }) } as any,
    prisma,
    notificationService: { sendNotification: jest.fn<any>() } as any,
    reactionService: reactionService as any,
    connectedUsers,
    socketToUser,
    deliveryQueue,
  });
  return { handler, prisma, reactionService, deliveryQueue };
}

describe('#20991 — la panne d\'une lecture post-accusé n\'emporte pas l\'entrée de file', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('reaction:add', () => {
    it('enfile pour le pair HORS LIGNE alors que l\'agrégation a REJETÉ', async () => {
      // La forme exacte du défaut : `addReaction` a commis, le client a son
      // accusé, et `createUpdateEvent` — une LECTURE — rejette. Avant ce lot,
      // l\'exception sautait la diffusion ET l\'enfilage, donc le pair hors
      // ligne ne recevait la réaction JAMAIS : la file est son seul canal, et
      // rien ne la rejoue.
      const { handler, deliveryQueue } = buildHandler({
        createUpdateEvent: jest.fn<any>().mockRejectedValue(new Error('aggregation read timeout')),
      });

      await handler.handleReactionAdd(makeSocket(), { messageId: MESSAGE_ID, emoji: '👍' }, jest.fn());
      await flush();
      await flush();

      expect(deliveryQueue.enqueue).toHaveBeenCalledTimes(1);
      expect(deliveryQueue.enqueue).toHaveBeenCalledWith(
        OFFLINE_USER,
        expect.objectContaining({ messageId: MESSAGE_ID, conversationId: CONV_ID, eventType: 'reaction-added' })
      );
    });

    it('la charge enfilée dit « je n\'ai pas pu compter » — aucune agrégation INVENTÉE', async () => {
      // Le piège que ce témoin ferme : poser `{ count: 0 }` ou
      // `participantIds: []` serait pire que de se taire. iOS CALE le nombre de
      // lignes sur l\'agrégat servi (`ReactionLedger.calibrated`) : une liste
      // VIDE non nulle lui fait élaguer toutes les lignes attribuées à autrui.
      // Absente, elle vaut « le serveur ne nomme personne » — l\'état que les
      // trois clients déclarent déjà (iOS `aggregation?`, Android
      // `aggregation: … ? = null`).
      const { handler, deliveryQueue } = buildHandler({
        createUpdateEvent: jest.fn<any>().mockRejectedValue(new Error('aggregation read timeout')),
      });

      await handler.handleReactionAdd(makeSocket(), { messageId: MESSAGE_ID, emoji: '👍' }, jest.fn());
      await flush();
      await flush();

      const [, entry] = deliveryQueue.enqueue.mock.calls[0] as [string, Record<string, unknown>];
      const payload = entry.payload as Record<string, unknown>;
      expect(payload).toMatchObject({
        messageId: MESSAGE_ID,
        conversationId: CONV_ID,
        participantId: PARTICIPANT_ID,
        emoji: '👍',
        action: 'add',
      });
      expect(Object.prototype.hasOwnProperty.call(payload, 'aggregation')).toBe(false);
    });

    it('l\'accusé reste `success`, et il n\'est rendu qu\'UNE fois', async () => {
      const { handler } = buildHandler({
        createUpdateEvent: jest.fn<any>().mockRejectedValue(new Error('aggregation read timeout')),
      });
      const callback = jest.fn<any>();

      await handler.handleReactionAdd(makeSocket(), { messageId: MESSAGE_ID, emoji: '👍' }, callback);
      await flush();
      await flush();

      expect(callback).toHaveBeenCalledTimes(1);
      expect(callback).toHaveBeenCalledWith(
        expect.objectContaining({ success: true, data: { id: 'reaction-1', emoji: '👍' } })
      );
    });

    it('l\'agrégation SERVIE voyage intacte quand la lecture réussit', async () => {
      // Le chemin nominal n\'est pas dégradé par le correctif : sans ce témoin,
      // « ne jamais inventer d\'agrégation » se satisferait en n\'en servant
      // jamais aucune.
      const { handler, deliveryQueue } = buildHandler();

      await handler.handleReactionAdd(makeSocket(), { messageId: MESSAGE_ID, emoji: '👍' }, jest.fn());
      await flush();
      await flush();

      const [, entry] = deliveryQueue.enqueue.mock.calls[0] as [string, Record<string, unknown>];
      expect((entry.payload as Record<string, unknown>).aggregation).toEqual({
        emoji: '👍',
        count: 3,
        participantIds: [PARTICIPANT_ID, 'p-b', 'p-c'],
      });
    });

    it('le `conversationId` ne se relit PAS après l\'accusé — une seule lecture du message', async () => {
      // `_resolveParticipantId` lisait déjà `message.conversationId` AVANT
      // l\'écriture, et le jetait ; le bloc post-accusé relisait la MÊME ligne.
      // La seconde lecture était donc à la fois un aller-retour base de trop sur
      // le chemin le plus chaud des réactions, et un mode de panne qui emportait
      // l\'adresse de l\'enfilage.
      const { handler, prisma } = buildHandler();

      await handler.handleReactionAdd(makeSocket(), { messageId: MESSAGE_ID, emoji: '👍' }, jest.fn());
      await flush();
      await flush();

      expect((prisma.message.findUnique as jest.Mock)).toHaveBeenCalledTimes(1);
    });
  });

  describe('reaction:remove', () => {
    it('enfile le retrait pour le pair HORS LIGNE alors que l\'agrégation a REJETÉ', async () => {
      const { handler, deliveryQueue } = buildHandler({
        createUpdateEvent: jest.fn<any>().mockRejectedValue(new Error('aggregation read timeout')),
      });

      await handler.handleReactionRemove(makeSocket(), { messageId: MESSAGE_ID, emoji: '👍' }, jest.fn());
      await flush();
      await flush();

      expect(deliveryQueue.enqueue).toHaveBeenCalledTimes(1);
      expect(deliveryQueue.enqueue).toHaveBeenCalledWith(
        OFFLINE_USER,
        expect.objectContaining({ messageId: MESSAGE_ID, conversationId: CONV_ID, eventType: 'reaction-removed' })
      );
      const [, entry] = deliveryQueue.enqueue.mock.calls[0] as [string, Record<string, unknown>];
      expect(
        Object.prototype.hasOwnProperty.call(entry.payload as Record<string, unknown>, 'aggregation')
      ).toBe(false);
    });

    it('l\'accusé du retrait reste `success`, rendu une seule fois', async () => {
      const { handler } = buildHandler({
        createUpdateEvent: jest.fn<any>().mockRejectedValue(new Error('aggregation read timeout')),
      });
      const callback = jest.fn<any>();

      await handler.handleReactionRemove(makeSocket(), { messageId: MESSAGE_ID, emoji: '👍' }, callback);
      await flush();
      await flush();

      expect(callback).toHaveBeenCalledTimes(1);
      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    });

    it('le `conversationId` du retrait ne se relit PAS après l\'accusé', async () => {
      const { handler, prisma } = buildHandler();

      await handler.handleReactionRemove(makeSocket(), { messageId: MESSAGE_ID, emoji: '👍' }, jest.fn());
      await flush();
      await flush();

      expect((prisma.message.findUnique as jest.Mock)).toHaveBeenCalledTimes(1);
    });
  });
});

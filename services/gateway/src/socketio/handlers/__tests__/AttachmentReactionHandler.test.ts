/**
 * Unit tests for AttachmentReactionHandler
 * Covers: handleAdd, handleRemove, _apply (all branches incl. IDOR guard)
 *
 * @jest-environment node
 */

import { describe, it, expect, beforeEach, jest } from '@jest/globals';

// ─── Mocks ────────────────────────────────────────────────────────────────────

const mockResolveParticipantFromMessage = jest.fn() as jest.Mock<any>;

jest.mock('../../utils/participant-resolver', () => ({
  resolveParticipantFromMessage: (...args: unknown[]) => mockResolveParticipantFromMessage(...args),
}));

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: () => ({
      debug: jest.fn(),
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    }),
  },
}));

import { AttachmentReactionHandler } from '../AttachmentReactionHandler';
import type { Socket, Server as SocketIOServer } from 'socket.io';
import { SERVER_EVENTS, ROOMS } from '@meeshy/shared/types/socketio-events';

// ─── Factories ────────────────────────────────────────────────────────────────

const SOCKET_ID = 'socket-1';
const USER_ID = 'user-001';
const MSG_ID = '507f1f77bcf86cd799439011';
const ATTACH_ID = '507f1f77bcf86cd799439012';
const CONV_ID = '507f1f77bcf86cd799439013';
const PARTICIPANT_ID = 'participant-1';
const EMOJI = '👍';

function makeSocket(): Socket {
  return {
    id: SOCKET_ID,
    emit: jest.fn(),
  } as unknown as Socket;
}

function makeIo() {
  const toRoom = { emit: jest.fn() };
  return {
    to: jest.fn<any>().mockReturnValue(toRoom),
    _toRoom: toRoom,
  } as unknown as (SocketIOServer & { _toRoom: { emit: jest.Mock } });
}

function makeService(overrides: Record<string, any> = {}) {
  return {
    addAttachmentReaction: jest.fn<any>().mockResolvedValue({ changed: true }),
    removeAttachmentReaction: jest.fn<any>().mockResolvedValue(true),
    getReactionSummary: jest.fn<any>().mockResolvedValue({ '👍': 1 }),
    resolveConversationId: jest.fn<any>().mockResolvedValue(CONV_ID),
    ...overrides,
  };
}

function makePrisma(attachResult: unknown = { messageId: MSG_ID }): any {
  return {
    messageAttachment: {
      findUnique: jest.fn<any>().mockResolvedValue(attachResult),
    },
    message: {
      findUnique: jest.fn<any>().mockResolvedValue(null),
    },
    participant: {
      findMany: jest.fn<any>().mockResolvedValue([]),
    },
  };
}

function makeDeliveryQueue() {
  return { enqueue: jest.fn<any>().mockResolvedValue(1) };
}

function makeConnectedUsers() {
  const users = new Map();
  users.set(USER_ID, {
    id: USER_ID, socketId: SOCKET_ID, isAnonymous: false, language: 'fr', resolvedLanguages: [],
  });
  return users;
}

function makeHandler({
  io = makeIo(),
  prisma = makePrisma(),
  service = makeService(),
  connectedUsers = makeConnectedUsers(),
  socketToUser = new Map([[SOCKET_ID, USER_ID]]),
  deliveryQueue = undefined as ReturnType<typeof makeDeliveryQueue> | undefined,
} = {}) {
  const handler = new AttachmentReactionHandler({ io: io as any, prisma: prisma as any, service: service as any, connectedUsers, socketToUser });
  if (deliveryQueue) handler.setDeliveryQueue(deliveryQueue as any);
  return {
    handler,
    io,
    prisma,
    service,
    deliveryQueue,
  };
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('AttachmentReactionHandler', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockResolveParticipantFromMessage.mockResolvedValue({
      participantId: PARTICIPANT_ID,
      userId: USER_ID,
      isAnonymous: false,
      displayName: 'Alice',
    });
  });

  const validData = { attachmentId: ATTACH_ID, messageId: MSG_ID, emoji: EMOJI };

  // ── handleAdd ─────────────────────────────────────────────────────────────

  describe('handleAdd', () => {
    it('calls addAttachmentReaction and emits ATTACHMENT_REACTION_ADDED', async () => {
      const cb = jest.fn();
      const { handler, io, service } = makeHandler();
      const socket = makeSocket();

      await handler.handleAdd(socket, validData, cb);

      expect(service.addAttachmentReaction).toHaveBeenCalledWith({
        attachmentId: ATTACH_ID,
        messageId: MSG_ID,
        participantId: PARTICIPANT_ID,
        emoji: EMOJI,
      });
      const toRoom = (io as any)._toRoom;
      expect((io as any).to).toHaveBeenCalledWith(ROOMS.conversation(CONV_ID));
      expect(toRoom.emit).toHaveBeenCalledWith(
        SERVER_EVENTS.ATTACHMENT_REACTION_ADDED,
        expect.objectContaining({
          attachmentId: ATTACH_ID,
          messageId: MSG_ID,
          conversationId: CONV_ID,
          participantId: PARTICIPANT_ID,
          emoji: EMOJI,
          action: 'add',
        })
      );
      expect(cb).toHaveBeenCalledWith({ success: true });
    });

    // Frontière Zod : mêmes refus que les trois jumelles de réaction. Le vrai
    // schéma est exercé (aucun mock de `validateSocketEvent`), donc ces témoins
    // tombent si le schéma est débranché ou affaibli.
    it('rejects missing attachmentId at the Zod boundary', async () => {
      const cb = jest.fn();
      const { handler, service } = makeHandler();
      const socket = makeSocket();

      await handler.handleAdd(socket, { attachmentId: '', messageId: MSG_ID, emoji: EMOJI }, cb);

      expect(cb).toHaveBeenCalledWith({ success: false, error: expect.stringContaining('Validation failed') });
      expect(service.addAttachmentReaction).not.toHaveBeenCalled();
    });

    it('rejects missing messageId at the Zod boundary', async () => {
      const cb = jest.fn();
      const { handler } = makeHandler();
      const socket = makeSocket();

      await handler.handleAdd(socket, { attachmentId: ATTACH_ID, messageId: '', emoji: EMOJI }, cb);

      expect(cb).toHaveBeenCalledWith({ success: false, error: expect.stringContaining('Validation failed') });
    });

    it('rejects missing emoji at the Zod boundary', async () => {
      const cb = jest.fn();
      const { handler } = makeHandler();
      const socket = makeSocket();

      await handler.handleAdd(socket, { attachmentId: ATTACH_ID, messageId: MSG_ID, emoji: '' }, cb);

      expect(cb).toHaveBeenCalledWith({ success: false, error: expect.stringContaining('Validation failed') });
    });

    it('rejects an over-long emoji (> EMOJI_MAX_LENGTH) at the boundary — parity with the reaction twins', async () => {
      const cb = jest.fn();
      const { handler, service } = makeHandler();
      const socket = makeSocket();

      await handler.handleAdd(socket, { attachmentId: ATTACH_ID, messageId: MSG_ID, emoji: 'a'.repeat(40) }, cb);

      expect(cb).toHaveBeenCalledWith({ success: false, error: expect.stringContaining('Validation failed') });
      expect(service.addAttachmentReaction).not.toHaveBeenCalled();
    });

    it('rejects optimistic messageId (cid_* format) — not a valid ObjectId', async () => {
      const cb = jest.fn();
      const { handler } = makeHandler();
      const socket = makeSocket();

      await handler.handleAdd(socket, { attachmentId: ATTACH_ID, messageId: 'cid_abc123', emoji: EMOJI }, cb);

      expect(cb).toHaveBeenCalledWith({ success: false, error: expect.stringContaining('Validation failed') });
    });

    it('rejects non-ObjectId attachmentId', async () => {
      const cb = jest.fn();
      const { handler } = makeHandler();
      const socket = makeSocket();

      await handler.handleAdd(socket, { attachmentId: 'not-an-objectid', messageId: MSG_ID, emoji: EMOJI }, cb);

      expect(cb).toHaveBeenCalledWith({ success: false, error: expect.stringContaining('Validation failed') });
    });

    it('returns error when socket is not in socketToUser map', async () => {
      const cb = jest.fn();
      const socketToUser = new Map<string, string>();
      const { handler } = makeHandler({ socketToUser });
      const socket = makeSocket();

      await handler.handleAdd(socket, validData, cb);

      expect(cb).toHaveBeenCalledWith({ success: false, error: 'User not authenticated' });
    });

    it('returns error when resolveParticipantFromMessage returns null', async () => {
      mockResolveParticipantFromMessage.mockResolvedValue(null);
      const cb = jest.fn();
      const { handler } = makeHandler();
      const socket = makeSocket();

      await handler.handleAdd(socket, validData, cb);

      expect(cb).toHaveBeenCalledWith({ success: false, error: 'Could not resolve participant' });
    });

    it('returns error when resolveConversationId returns null', async () => {
      const service = makeService({ resolveConversationId: jest.fn<any>().mockResolvedValue(null) });
      const cb = jest.fn();
      const { handler } = makeHandler({ service });
      const socket = makeSocket();

      await handler.handleAdd(socket, validData, cb);

      expect(cb).toHaveBeenCalledWith({ success: false, error: 'Message not found' });
    });

    it('returns error when attachment is not found (IDOR guard — null)', async () => {
      const prisma = makePrisma(null);
      const cb = jest.fn();
      const { handler } = makeHandler({ prisma });
      const socket = makeSocket();

      await handler.handleAdd(socket, validData, cb);

      expect(cb).toHaveBeenCalledWith({ success: false, error: 'Attachment not found' });
    });

    it('returns error when attachment belongs to a different message (IDOR guard)', async () => {
      const prisma = makePrisma({ messageId: 'different-message-id-111111111111' });
      const cb = jest.fn();
      const { handler } = makeHandler({ prisma });
      const socket = makeSocket();

      await handler.handleAdd(socket, validData, cb);

      expect(cb).toHaveBeenCalledWith({ success: false, error: 'Attachment not found' });
    });

    it('handles callback being undefined (no crash)', async () => {
      const { handler } = makeHandler();
      const socket = makeSocket();

      await expect(handler.handleAdd(socket, validData, undefined)).resolves.toBeUndefined();
    });

    it('returns error message from Error on service failure', async () => {
      const service = makeService({
        addAttachmentReaction: jest.fn<any>().mockRejectedValue(new Error('DB write failed')),
      });
      const cb = jest.fn();
      const { handler } = makeHandler({ service });
      const socket = makeSocket();

      await handler.handleAdd(socket, validData, cb);

      expect(cb).toHaveBeenCalledWith({ success: false, error: 'DB write failed' });
    });

    it('returns generic Failed on non-Error exception', async () => {
      const service = makeService({
        addAttachmentReaction: jest.fn<any>().mockRejectedValue('string error'),
      });
      const cb = jest.fn();
      const { handler } = makeHandler({ service });
      const socket = makeSocket();

      await handler.handleAdd(socket, validData, cb);

      expect(cb).toHaveBeenCalledWith({ success: false, error: 'Failed' });
    });

    it('includes timestamp in emitted event', async () => {
      const cb = jest.fn();
      const { handler, io } = makeHandler();
      const socket = makeSocket();

      await handler.handleAdd(socket, validData, cb);

      const toRoom = (io as any)._toRoom;
      const emittedData = (toRoom.emit as jest.Mock).mock.calls[0][1] as any;
      expect(typeof emittedData.timestamp).toBe('string');
      expect(new Date(emittedData.timestamp).getTime()).toBeGreaterThan(0);
    });

    it('includes reaction summary in emitted event', async () => {
      const summary = { '👍': 3, '❤️': 1 };
      const service = makeService({ getReactionSummary: jest.fn<any>().mockResolvedValue(summary) });
      const cb = jest.fn();
      const { handler, io } = makeHandler({ service });
      const socket = makeSocket();

      await handler.handleAdd(socket, validData, cb);

      const toRoom = (io as any)._toRoom;
      const emittedData = (toRoom.emit as jest.Mock).mock.calls[0][1] as any;
      expect(emittedData.reactionSummary).toEqual(summary);
    });

    it('idempotent no-op re-add (changed:false) — replies success but does NOT re-broadcast', async () => {
      // The participant already had exactly this emoji on this attachment
      // (optimistic double-fire, a socket retry after a lost ACK, or a second
      // device echoing the same tap). Nothing changed in the DB, so we must not
      // re-emit ATTACHMENT_REACTION_ADDED to every socket in the room — mirrors
      // ReactionHandler's `unchanged` guard (iter 134).
      const service = makeService({
        addAttachmentReaction: jest.fn<any>().mockResolvedValue({ changed: false }),
      });
      const cb = jest.fn();
      const { handler, io } = makeHandler({ service });
      const socket = makeSocket();

      await handler.handleAdd(socket, validData, cb);

      const toRoom = (io as any)._toRoom;
      expect(toRoom.emit).not.toHaveBeenCalled();
      expect(service.getReactionSummary).not.toHaveBeenCalled();
      expect(cb).toHaveBeenCalledWith({ success: true });
    });
  });

  // ── handleRemove ──────────────────────────────────────────────────────────

  describe('handleRemove', () => {
    it('calls removeAttachmentReaction and emits ATTACHMENT_REACTION_REMOVED', async () => {
      const cb = jest.fn();
      const { handler, io, service } = makeHandler();
      const socket = makeSocket();

      await handler.handleRemove(socket, validData, cb);

      expect(service.removeAttachmentReaction).toHaveBeenCalledWith({
        attachmentId: ATTACH_ID,
        participantId: PARTICIPANT_ID,
        emoji: EMOJI,
      });
      const toRoom = (io as any)._toRoom;
      expect(toRoom.emit).toHaveBeenCalledWith(
        SERVER_EVENTS.ATTACHMENT_REACTION_REMOVED,
        expect.objectContaining({ action: 'remove', attachmentId: ATTACH_ID })
      );
      expect(cb).toHaveBeenCalledWith({ success: true });
    });

    it('runs same Zod boundary as handleAdd — missing fields', async () => {
      const cb = jest.fn();
      const { handler, service } = makeHandler();
      const socket = makeSocket();

      await handler.handleRemove(socket, { attachmentId: '', messageId: MSG_ID, emoji: EMOJI }, cb);

      expect(cb).toHaveBeenCalledWith({ success: false, error: expect.stringContaining('Validation failed') });
      expect(service.removeAttachmentReaction).not.toHaveBeenCalled();
    });

    it('runs IDOR guard — attachment belongs to different message', async () => {
      const prisma = makePrisma({ messageId: 'different-msg-id-111111111111' });
      const cb = jest.fn();
      const { handler } = makeHandler({ prisma });
      const socket = makeSocket();

      await handler.handleRemove(socket, validData, cb);

      expect(cb).toHaveBeenCalledWith({ success: false, error: 'Attachment not found' });
    });

    it('does not call addAttachmentReaction when removing', async () => {
      const cb = jest.fn();
      const { handler, service } = makeHandler();
      const socket = makeSocket();

      await handler.handleRemove(socket, validData, cb);

      expect(service.addAttachmentReaction).not.toHaveBeenCalled();
      expect(service.removeAttachmentReaction).toHaveBeenCalledTimes(1);
    });

    it('idempotent already-absent remove (returns false) — replies success but does NOT broadcast', async () => {
      // The reaction is already gone (a retry after a lost ACK, a double-tap, or
      // a second device echoing the un-react). Re-emitting ATTACHMENT_REACTION_
      // REMOVED would clear the indicator for peers who never had it, and
      // replying error would make the client roll its optimistic un-react back
      // and re-show a reaction that is gone. Mirrors ReactionHandler's
      // already-absent guard.
      const service = makeService({
        removeAttachmentReaction: jest.fn<any>().mockResolvedValue(false),
      });
      const cb = jest.fn();
      const { handler, io } = makeHandler({ service });
      const socket = makeSocket();

      await handler.handleRemove(socket, validData, cb);

      const toRoom = (io as any)._toRoom;
      expect(toRoom.emit).not.toHaveBeenCalled();
      expect(service.getReactionSummary).not.toHaveBeenCalled();
      expect(cb).toHaveBeenCalledWith({ success: true });
    });
  });

  // ── offline delivery queue ──────────────────────────────────────────────
  // Mirror of ReactionHandler's offline enqueue: an attachment reaction toggled
  // while a participant is offline must be queued and replayed on reconnect,
  // otherwise their cached per-attachment reactionSummary stays stale forever.
  describe('offline delivery queue', () => {
    const OFFLINE_USER = 'user-offline';
    const OFFLINE_PARTICIPANT = 'participant-offline';

    function prismaWithParticipants() {
      const prisma = makePrisma();
      prisma.participant.findMany.mockResolvedValue([
        { id: PARTICIPANT_ID, userId: USER_ID },          // the actor
        { id: OFFLINE_PARTICIPANT, userId: OFFLINE_USER }, // an offline peer
      ]);
      return prisma;
    }

    /**
     * L'enfilage hors ligne part en promesse DÉTACHÉE
     * (`void this._enqueueOfflineAttachmentReactionEvent(…).catch(…)`,
     * `AttachmentReactionHandler.ts`) : `await handler.handleAdd(…)` ne
     * l'attend PAS. Ces témoins l'observaient donc par CHANCE d'ordonnancement
     * des microtâches, et un `await` de plus dans la chaîne de lecture des
     * participants les a fait tomber — sans que la production change de
     * comportement (#20050 : l'audit adversarial du lot a isolé le tick).
     *
     * `setImmediate` franchit la phase « check », après laquelle toutes les
     * microtâches en attente ont été drainées : c'est le patron que le
     * `CLAUDE.md` du gateway prescrit pour une promesse détachée — « se prouve
     * par le runtime, pas par le retour de l'appelant ».
     *
     * **Il va dans les DEUX sens** : un témoin NÉGATIF qui n'attend pas non
     * plus passe trivialement, sans avoir rien prouvé. Les deux
     * `not.toHaveBeenCalled()` de ce bloc attendent donc aussi.
     */
    const apresLEnfilageDetache = (): Promise<void> =>
      new Promise((resolve) => { setImmediate(resolve); });


    /**
     * #20989 — le pair CONNECTÉ qui a fermé le fil.
     *
     * Les témoins voisins disent que la file n'enfile QUE les hors-ligne, et
     * c'est juste. Il restait à dire par où un pair en ligne mais sorti de la
     * room est atteint : sa room PERSONNELLE, que sa socket garde en quittant
     * un fil. Sans elle, son `reactionSummary` par pièce jointe restait faux
     * jusqu'à un rechargement complet de la conversation.
     */
    it('adresse la room PERSONNELLE de chaque participant vivant, en plus de la room de conversation', async () => {
      const prisma = prismaWithParticipants();
      const { handler, io } = makeHandler({ prisma });

      await handler.handleAdd(makeSocket(), validData, jest.fn());
      await apresLEnfilageDetache();

      const target = (io.to as jest.Mock).mock.calls
        .map((call: unknown[]) => call[0])
        .find((arg: unknown) => Array.isArray(arg));
      expect(target).toEqual(
        expect.arrayContaining([`conversation:${CONV_ID}`, `user:${USER_ID}`, `user:${OFFLINE_USER}`]),
      );
    });

    it('enqueues attachment-reaction-added for offline peers, excluding the actor', async () => {
      const prisma = prismaWithParticipants();
      const deliveryQueue = makeDeliveryQueue();
      const { handler } = makeHandler({ prisma, deliveryQueue });
      const socket = makeSocket();

      await handler.handleAdd(socket, validData, jest.fn());

      await apresLEnfilageDetache();

      expect(deliveryQueue.enqueue).toHaveBeenCalledTimes(1);
      const [queueKey, entry] = deliveryQueue.enqueue.mock.calls[0];
      expect(queueKey).toBe(OFFLINE_USER);
      expect(entry).toEqual(expect.objectContaining({
        messageId: MSG_ID,
        conversationId: CONV_ID,
        eventType: 'attachment-reaction-added',
        dedupKey: `${ATTACH_ID}:${PARTICIPANT_ID}:${EMOJI}`,
      }));
      expect(entry.payload).toEqual(expect.objectContaining({
        attachmentId: ATTACH_ID,
        messageId: MSG_ID,
        emoji: EMOJI,
        action: 'add',
      }));
    });

    /**
     * #17026 — HUITIÈME site de la famille, trouvé par l'audit adversarial.
     *
     * `emitServerEvent(io.to(room), …)` précédait
     * `_enqueueOfflineAttachmentReactionEvent` dans le MÊME `try`, dont le
     * `catch` journalise « post-success side-effects failed ». Une diffusion
     * tombée — `emitServerEvent` fait un `.emit()` NU, et `serverEmit.ts`
     * documente lui-même l'incident de production du 2026-08-25 où il levait
     * sur quatorze sites — annulait donc l'enfilage, et le `reactionSummary`
     * par pièce jointe d'un participant hors ligne était perdu
     * DÉFINITIVEMENT : le doc-comment de l'enfilage dit que seul « an
     * unrelated full refetch » le répare.
     *
     * La règle était écrite VINGT LIGNES PLUS BAS, dans ce même `try`, pour
     * l'autre canal latéral (« ni emporter l'entrée de file hors ligne qui la
     * précède ») — et la jumelle REST `broadcastReactionMutation` appliquait
     * déjà la bonne forme. Ni l'issue, ni ma relecture, ni mon cliquet ne l'ont
     * vu : le cliquet était AVEUGLE à l'émission par helper, qui est l'idiome
     * dominant du dépôt.
     */
    it('#17026 — une diffusion vivante qui LÈVE n’emporte pas l’enfilage de la réaction', async () => {
      const prisma = prismaWithParticipants();
      const deliveryQueue = makeDeliveryQueue();
      const io = makeIo();
      // `emit` lève : adaptateur ou encodeur en défaut, ce que `serverEmit.ts`
      // affirme sur mesure de production.
      (io as unknown as { _toRoom: { emit: jest.Mock } })._toRoom.emit.mockImplementation(() => {
        throw new Error('adapter down');
      });
      const { handler } = makeHandler({ io, prisma, deliveryQueue });
      const socket = makeSocket();

      await handler.handleAdd(socket, validData, jest.fn());

      await apresLEnfilageDetache();

      // Le pair EN LIGNE a perdu sa diffusion — il n'y a rien à y faire. Le
      // pair ABSENT a sa file, et c'est sa seule voie.
      expect(deliveryQueue.enqueue).toHaveBeenCalledTimes(1);
      expect(deliveryQueue.enqueue.mock.calls[0][0]).toBe(OFFLINE_USER);
    });

    it('enqueues attachment-reaction-removed on remove', async () => {
      const prisma = prismaWithParticipants();
      const deliveryQueue = makeDeliveryQueue();
      const { handler } = makeHandler({ prisma, deliveryQueue });
      const socket = makeSocket();

      await handler.handleRemove(socket, validData, jest.fn());

      await apresLEnfilageDetache();

      expect(deliveryQueue.enqueue).toHaveBeenCalledTimes(1);
      const [, entry] = deliveryQueue.enqueue.mock.calls[0];
      expect(entry.eventType).toBe('attachment-reaction-removed');
      expect(entry.payload).toEqual(expect.objectContaining({ action: 'remove' }));
    });

    it('skips peers that are currently online (already got the live broadcast)', async () => {
      const prisma = prismaWithParticipants();
      const deliveryQueue = makeDeliveryQueue();
      // Mark the offline peer as online → nobody left to enqueue for.
      const connectedUsers = makeConnectedUsers();
      connectedUsers.set(OFFLINE_USER, { id: OFFLINE_USER } as any);
      const { handler } = makeHandler({ prisma, deliveryQueue, connectedUsers });
      const socket = makeSocket();

      await handler.handleAdd(socket, validData, jest.fn());

      await apresLEnfilageDetache();

      expect(deliveryQueue.enqueue).not.toHaveBeenCalled();
    });

    it('does nothing when no delivery queue is wired (no crash)', async () => {
      const prisma = prismaWithParticipants();
      const { handler } = makeHandler({ prisma }); // no deliveryQueue
      const socket = makeSocket();

      const cb = jest.fn();
      await expect(handler.handleAdd(socket, validData, cb)).resolves.toBeUndefined();
      expect(cb).toHaveBeenCalledWith({ success: true });
    });

    it('does not enqueue on an idempotent no-op re-add (changed:false)', async () => {
      const prisma = prismaWithParticipants();
      const deliveryQueue = makeDeliveryQueue();
      const service = makeService({
        addAttachmentReaction: jest.fn<any>().mockResolvedValue({ changed: false }),
      });
      const { handler } = makeHandler({ prisma, service, deliveryQueue });
      const socket = makeSocket();

      await handler.handleAdd(socket, validData, jest.fn());

      await apresLEnfilageDetache();

      expect(deliveryQueue.enqueue).not.toHaveBeenCalled();
    });
  });
});

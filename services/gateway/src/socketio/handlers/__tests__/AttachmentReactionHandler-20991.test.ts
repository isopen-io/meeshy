/**
 * #20991 — la TAILLE de ce que l'agrégation emporte, sur la réaction à une
 * pièce jointe.
 *
 * Ce site n'a PAS de lecture redondante à retirer (sa conversation lui est
 * donnée en paramètre, et sa lecture d'audience porte déjà son repli, #20989) :
 * il ne reste que l'agrégation, `getReactionSummary`, et elle gouverne la
 * diffusion comme l'enfilage durable.
 *
 * Le lot a tranché de ne pas la dégrader — `reactionSummary` n'enrichit pas la
 * charge, il EST la charge, et le miroir Kotlin l'applique en bloc
 * (`MessageDeltaApplier.kt`), donc un résumé fabriqué s'inscrirait durablement
 * chez le destinataire hors ligne, le seul que rien ne viendra contredire.
 *
 * Ce témoin ne célèbre donc pas un correctif : il DIT CE QU'ON PERD, pour que
 * le choix soit mesuré et non supposé. Il tombera le jour où #21050 donnera le
 * troisième terme — une entrée de file qui demande une resynchronisation au lieu
 * de porter un agrégat. C'est son office.
 *
 * @jest-environment node
 */

import { describe, it, expect, beforeEach, jest } from '@jest/globals';

const mockResolveParticipantFromMessage = jest.fn() as jest.Mock<any>;

jest.mock('../../utils/participant-resolver', () => ({
  resolveParticipantFromMessage: (...args: unknown[]) => mockResolveParticipantFromMessage(...args),
}));

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() }) },
}));

import { AttachmentReactionHandler } from '../AttachmentReactionHandler';
import type { Socket } from 'socket.io';

const SOCKET_ID = 'socket-1';
const USER_ID = 'user-001';
const MSG_ID = '507f1f77bcf86cd799439011';
const ATTACH_ID = '507f1f77bcf86cd799439012';
const CONV_ID = '507f1f77bcf86cd799439013';
const PARTICIPANT_ID = 'participant-1';
const OFFLINE_USER = 'user-offline';

const flush = () => new Promise(resolve => setImmediate(resolve));

const makeSocket = (): Socket => ({ id: SOCKET_ID, emit: jest.fn() }) as unknown as Socket;

function buildHandler(summary: { readonly rejects: boolean }) {
  const roomEmit = jest.fn();
  const io = { to: jest.fn<any>().mockReturnValue({ emit: roomEmit }) };
  const deliveryQueue = { enqueue: jest.fn<any>().mockResolvedValue(1) };
  const service = {
    addAttachmentReaction: jest.fn<any>().mockResolvedValue({ changed: true }),
    removeAttachmentReaction: jest.fn<any>().mockResolvedValue(true),
    resolveConversationId: jest.fn<any>().mockResolvedValue(CONV_ID),
    getReactionSummary: summary.rejects
      ? jest.fn<any>().mockRejectedValue(new Error('attachment aggregation read timeout'))
      : jest.fn<any>().mockResolvedValue({ '👍': 1 }),
  };
  const prisma = {
    messageAttachment: { findUnique: jest.fn<any>().mockResolvedValue({ messageId: MSG_ID }) },
    message: { findUnique: jest.fn<any>().mockResolvedValue(null) },
    participant: {
      findMany: jest.fn<any>().mockResolvedValue([
        { id: PARTICIPANT_ID, userId: USER_ID },
        { id: 'participant-offline', userId: OFFLINE_USER },
      ]),
    },
  };
  const connectedUsers = new Map<string, any>([
    [USER_ID, { id: USER_ID, socketId: SOCKET_ID, isAnonymous: false, language: 'fr', resolvedLanguages: [] }],
  ]);
  const handler = new AttachmentReactionHandler({
    io: io as any,
    prisma: prisma as any,
    service: service as any,
    connectedUsers,
    socketToUser: new Map([[SOCKET_ID, USER_ID]]),
  });
  handler.setDeliveryQueue(deliveryQueue as any);
  return { handler, deliveryQueue, roomEmit, service };
}

describe("#20991 — l'agrégation d'une réaction de pièce jointe : ce qu'on perd, dit", () => {
  beforeEach(() => {
    mockResolveParticipantFromMessage.mockResolvedValue({
      participantId: PARTICIPANT_ID,
      userId: USER_ID,
      isAnonymous: false,
    });
  });

  it("enfile pour le pair hors ligne quand l'agrégation RÉPOND", async () => {
    const { handler, deliveryQueue } = buildHandler({ rejects: false });

    await handler.handleAdd(makeSocket(), { attachmentId: ATTACH_ID, messageId: MSG_ID, emoji: '👍' }, jest.fn());
    await flush();

    expect(deliveryQueue.enqueue).toHaveBeenCalledWith(
      OFFLINE_USER,
      expect.objectContaining({ eventType: 'attachment-reaction-added' })
    );
  });

  it("ne fabrique AUCUN résumé quand l'agrégation TOMBE : le pair hors ligne n'apprend rien, et l'ACK reste success", async () => {
    const { handler, deliveryQueue } = buildHandler({ rejects: true });
    const callback = jest.fn<any>();

    await handler.handleAdd(makeSocket(), { attachmentId: ATTACH_ID, messageId: MSG_ID, emoji: '👍' }, callback);
    await flush();

    // L'écriture est COMMISE : l'ACK ne se retourne pas sur une panne de
    // lecture postérieure — sinon le client défait une réaction en base.
    expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    // Et voici le prix, mesuré : rien n'atteindra le pair hors ligne.
    expect(deliveryQueue.enqueue).not.toHaveBeenCalled();
  });
});

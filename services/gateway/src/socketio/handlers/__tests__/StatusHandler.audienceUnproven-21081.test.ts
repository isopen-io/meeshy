/**
 * #21081 — une AUDIENCE non prouvée tait la frappe, sur les TROIS chemins.
 *
 * #20990 a posé cet arbitrage pour la lecture de participation
 * (`scan-incomplete`) : une liste de REFUS incomplète est indiscernable d'une
 * absence de refus, donc la servir DIFFUSE vers les lecteurs que la loi des
 * cercles (#14107, MSG-05) et le blocage refusent. La lecture des occupants de
 * la room est une SECONDE source de la même liste, donc une seconde façon de
 * ne rien prouver — et elle a sa propre cause (`occupants-unproven`), parce
 * qu'un journal qui confond les deux envoie regarder la mauvaise panne.
 *
 * Le coût d'un refus reste BORNÉ à 15 s par les filets clients, que le
 * doc-comment du verdict énumère ; celui d'une fuite de frappe ne l'est pas.
 *
 * @jest-environment node
 */
import { describe, it, expect, beforeEach, jest } from '@jest/globals';

const mockNormalizeConversationId = jest.fn() as jest.Mock<any>;
const mockGetConnectedUser = jest.fn() as jest.Mock<any>;
const mockValidateSocketEvent = jest.fn() as jest.Mock<any>;
const mockResolveParticipant = jest.fn() as jest.Mock<any>;

jest.mock('../../utils/socket-helpers', () => ({
  normalizeConversationId: (...args: unknown[]) => mockNormalizeConversationId(...args),
  getConnectedUser: (...args: unknown[]) => mockGetConnectedUser(...args),
}));

jest.mock('../../utils/participant-resolver', () => ({
  resolveParticipant: (...args: unknown[]) => mockResolveParticipant(...args),
}));

jest.mock('../../../middleware/validation.js', () => ({
  validateSocketEvent: (...args: unknown[]) => mockValidateSocketEvent(...args),
}));

jest.mock('../../../validation/socket-event-schemas.js', () => ({
  SocketTypingSchema: {},
}));

jest.mock('../../../utils/logger-enhanced.js', () => ({
  enhancedLogger: {
    child: () => ({ debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() }),
  },
}));

import {
  CONV_ID,
  SOCKET_ID,
  USER_ID,
  makeBrokenRoomIo,
  makeHandler,
  makeHangingRoomIo,
  makePrisma,
  makeSocket,
} from './status-handler-fixtures';

const DB_USER = { id: USER_ID, username: 'alice', firstName: null, lastName: null, displayName: 'Alice' };

/** Une room dont UNE socket n'a pas de room personnelle : innommable pour `except`. */
const orphanRoomIo = () => ({
  in: () => ({ fetchSockets: async () => [{ id: 'orphan', rooms: new Set(['orphan']) }] }),
});

const prismaWithIdentity = () => makePrisma({
  user: { findUnique: jest.fn<any>().mockResolvedValue(DB_USER) },
  participant: { findMany: jest.fn<any>().mockResolvedValue([{ userId: USER_ID }]) },
});

describe('#21081 — une audience non prouvée ne DIFFUSE pas', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockNormalizeConversationId.mockResolvedValue(CONV_ID);
    mockValidateSocketEvent.mockReturnValue({ success: true, data: { conversationId: CONV_ID } });
    mockGetConnectedUser.mockReturnValue({
      user: { id: USER_ID, isAnonymous: false, socketId: SOCKET_ID, language: 'fr', resolvedLanguages: [] },
      realUserId: USER_ID,
    });
    mockResolveParticipant.mockResolvedValue({
      participantId: 'participant-1', userId: USER_ID, isAnonymous: false, displayName: 'Alice',
    });
  });

  it('typing:start — lecture des occupants TOMBÉE ⇒ aucune émission', async () => {
    const socket = makeSocket();
    const handler = makeHandler({ prisma: prismaWithIdentity(), io: makeBrokenRoomIo() });

    await handler.handleTypingStart(socket, { conversationId: CONV_ID });

    expect(socket.to).not.toHaveBeenCalled();
  });

  it('typing:stop — lecture des occupants TOMBÉE ⇒ aucune émission', async () => {
    // La rétractation passe par le MÊME verdict, et l'arbitrage y est le même
    // aux deux polarités (#20990) : les trois clients périment la pastille.
    const socket = makeSocket();
    const working = prismaWithIdentity();
    const handler = makeHandler({ prisma: working });
    await handler.handleTypingStart(socket, { conversationId: CONV_ID });
    (socket.to as jest.Mock).mockClear();

    const broken = makeHandler({ prisma: working, io: makeBrokenRoomIo() });
    // Le suivi vit par SOCKET : rejouer le start sur le handler cassé pose
    // l'entrée sans rien diffuser, puis le stop a quelque chose à rétracter.
    await broken.handleTypingStart(socket, { conversationId: CONV_ID });
    (socket.to as jest.Mock).mockClear();
    await broken.handleTypingStop(socket, { conversationId: CONV_ID });

    expect(socket.to).not.toHaveBeenCalled();
  });

  it('typing:stop sur DÉCONNEXION — lecture des occupants TOMBÉE ⇒ broadcastFn jamais appelé', async () => {
    const socket = makeSocket();
    const handler = makeHandler({ prisma: prismaWithIdentity(), io: makeBrokenRoomIo() });
    await handler.handleTypingStart(socket, { conversationId: CONV_ID });

    const broadcastFn = jest.fn();
    await handler.handleSocketDisconnecting(SOCKET_ID, broadcastFn, undefined);

    expect(broadcastFn).not.toHaveBeenCalled();
  });

  it('une socket INNOMMABLE dans la room tait aussi la frappe (réciproque de #20817)', async () => {
    const socket = makeSocket();
    const handler = makeHandler({ prisma: prismaWithIdentity(), io: orphanRoomIo() });

    await handler.handleTypingStart(socket, { conversationId: CONV_ID });

    expect(socket.to).not.toHaveBeenCalled();
  });

  /**
   * Constat C1 de l'audit adversarial — Redis INDISPONIBLE, et la lecture ne
   * rejette pas : elle PEND.
   *
   * Sans échéance, ces trois chemins ne rendaient JAMAIS la main. Le plus cher
   * des trois est la déconnexion : elle bloque DANS son `try`, donc son
   * `finally` ne tourne pas — et ce `finally` existe pour deux raisons qu'il
   * écrit lui-même, « a skipped delete leaks the socket's activeTypers entry
   * (memory) while peers keep a phantom "typing…" indicator for a user who has
   * left ». Le témoin assert donc sur le NETTOYAGE, pas seulement sur le
   * silence : c'est la propriété qu'une attente infinie détruit.
   */
  describe('Redis indisponible — la lecture PEND au lieu de rejeter', () => {
    it('typing:start rend la main et ne diffuse pas', async () => {
      const socket = makeSocket();
      const handler = makeHandler({ prisma: prismaWithIdentity(), io: makeHangingRoomIo() });

      await handler.handleTypingStart(socket, { conversationId: CONV_ID });

      expect(socket.to).not.toHaveBeenCalled();
      handler.destroy();
    }, 10_000);

    it('la DÉCONNEXION rend la main, donc son `finally` nettoie le suivi', async () => {
      const socket = makeSocket();
      // Le start se fait sur une room LISIBLE : il faut une entrée de suivi à
      // nettoyer pour que le témoin ait quelque chose à observer.
      const handler = makeHandler({ prisma: prismaWithIdentity() });
      await handler.handleTypingStart(socket, { conversationId: CONV_ID });
      expect((handler as unknown as { activeTypers: Map<string, unknown> }).activeTypers.has(SOCKET_ID)).toBe(true);

      // Puis Redis tombe, et la déconnexion arrive.
      (handler as unknown as { io: unknown }).io = makeHangingRoomIo();
      const broadcastFn = jest.fn();
      await handler.handleSocketDisconnecting(SOCKET_ID, broadcastFn, undefined);

      expect(broadcastFn).not.toHaveBeenCalled();
      expect((handler as unknown as { activeTypers: Map<string, unknown> }).activeTypers.has(SOCKET_ID)).toBe(false);
      handler.destroy();
    }, 10_000);
  });

  it('CONTRÔLE — la même mise en place DIFFUSE quand la room se lit', async () => {
    // Sans lui, les quatre témoins ci-dessus seraient aussi verts sur un
    // gestionnaire qui ne diffuse JAMAIS.
    const socket = makeSocket();
    const handler = makeHandler({ prisma: prismaWithIdentity() });

    await handler.handleTypingStart(socket, { conversationId: CONV_ID });

    expect(socket.to).toHaveBeenCalledTimes(1);
  });
});

/**
 * #23598 — la SUPPRESSION MULTI-APPAREIL de la frappe traverse les NŒUDS.
 *
 * Les deux `anotherIsTyping` de `StatusHandler` taisent un `typing:stop` tant
 * qu'un AUTRE appareil du même compte écrit encore — la pastille est un signal
 * par UTILISATEUR, pas par appareil. Ils posaient leur question à `userSockets`
 * et `activeTypers`, deux `Map` d'INSTANCE : un second appareil connecté à une
 * autre passerelle n'y a aucune entrée, donc le `typing:stop` du premier
 * rétractait une pastille que le second doit encore faire afficher.
 *
 * ## Ce que cette suite prouve, et ce qu'elle NE prouve pas
 *
 * Elle prouve la COMPOSITION du verdict — quel savoir décide, dans quel ordre,
 * et ce que devient une lecture qui n'a rien prouvé. Ses doubles d'`io`
 * répondent par room, donc ils peuvent dire « un appareil de ce compte frappe
 * ailleurs », ce que `makeRoomIo` ne sait pas dire.
 *
 * Elle ne prouve PAS que `socket.data` traverse réellement l'adaptateur Redis :
 * un double rendrait ce qu'on lui demande. C'est la prémisse du lot, et elle a
 * sa propre suite, sur deux instances et un `redis-server` réel —
 * `StatusHandler.crossNodeTypingData-23598.test.ts`.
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

import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { SOCKET_TYPING, type TypingDeviceIO } from '../../typingDeviceRegistry';
import {
  CONV_ID,
  SOCKET_ID,
  USER_ID,
  makeHandler,
  makePrisma,
  makeSocket,
  makeTypingClusterIo,
} from './status-handler-fixtures';

const DB_USER = { id: USER_ID, username: 'alice', firstName: null, lastName: null, displayName: 'Alice' };
const OTHER_CONV_ID = '507f1f77bcf86cd799439099';

/** Le prisma minimal que l'audience de frappe exige pour ADMETTRE la diffusion. */
const admittingPrisma = () => makePrisma({
  user: {
    findUnique: jest.fn<any>().mockResolvedValue(DB_USER),
    findMany: jest.fn<any>().mockResolvedValue([]),
  },
  participant: { findMany: jest.fn<any>().mockResolvedValue([{ id: 'participant-alice', userId: USER_ID }]) },
});

/**
 * Ce que la socket a réellement émis dans la room de la conversation.
 *
 * **Les émetteurs se DÉDOUBLONNENT, et c'est ce qui rend le compte juste.**
 * `makeSocket` pose `to: jest.fn().mockReturnValue(op)` — UN seul objet pour
 * tous les appels — donc `to.mock.results` rend N fois le même `emit`, dont les
 * appels se cumulent. Un relevé qui itérerait les résultats compterait chaque
 * émission autant de fois que `to()` a été appelée : mesuré, le premier jet de
 * ce fichier lisait 2 pour une seule rétraction, et aurait lu 1 pour zéro
 * rétraction suivie d'un `typing:start`. Un compte faux dans le sens HAUT fait
 * échouer un témoin juste ; dans le sens bas, il en valide un faux.
 */
const stopsBroadcastBy = (socket: any): unknown[] => {
  const vus = new Set<unknown>();
  const calls: unknown[][] = [];
  const recolte = (emit: any) => {
    if (vus.has(emit)) return;
    vus.add(emit);
    calls.push(...emit.mock.calls);
  };
  for (const resultat of socket.to.mock.results) {
    recolte(resultat.value.emit);
    for (const excepte of resultat.value.except.mock.results) recolte(excepte.value.emit);
  }
  return calls.filter(([event]) => event === SERVER_EVENTS.TYPING_STOP);
};

describe('#23598 — un second appareil sur un AUTRE nœud garde sa pastille', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockNormalizeConversationId.mockImplementation(async (id: string) => id);
    mockValidateSocketEvent.mockImplementation((_schema: unknown, data: any) => ({ success: true, data }));
    mockGetConnectedUser.mockReturnValue({
      user: { id: USER_ID, isAnonymous: false, socketId: SOCKET_ID, language: 'fr', resolvedLanguages: [] },
      realUserId: USER_ID,
    });
    mockResolveParticipant.mockResolvedValue({
      participantId: 'participant-alice', userId: USER_ID, isAnonymous: false, displayName: 'Alice',
    });
  });

  it('TAIT le typing:stop quand un appareil du même compte frappe sur un autre nœud', async () => {
    // La topologie du défaut : `userSockets` est VIDE (l'autre appareil n'est pas
    // sur ce nœud), et la grappe sait pourtant qu'il frappe. Avant ce lot, les
    // deux savoirs étaient le même, donc le `stop` partait.
    const handler = makeHandler({
      prisma: admittingPrisma(),
      userSockets: new Map<string, Set<string>>(),
      io: makeTypingClusterIo({
        occupantKeys: [USER_ID],
        devices: { [USER_ID]: { 'socket-sur-le-noeud-B': [CONV_ID] } },
      }),
    });
    const socket = makeSocket();

    await handler.handleTypingStart(socket, { conversationId: CONV_ID });
    await handler.handleTypingStop(socket, { conversationId: CONV_ID });

    expect(stopsBroadcastBy(socket)).toHaveLength(0);
  });

  it('DIFFUSE le typing:stop quand aucun autre appareil du compte ne frappe', async () => {
    // Le témoin de CONTRÔLE, et il n'est pas décoratif : sans lui, « rien n'a
    // été diffusé » serait aussi vrai d'un gestionnaire qui ne diffuse jamais.
    const handler = makeHandler({
      prisma: admittingPrisma(),
      userSockets: new Map<string, Set<string>>(),
      io: makeTypingClusterIo({
        occupantKeys: [USER_ID],
        // Un autre appareil EXISTE, dans une AUTRE conversation : la
        // suppression porte sur le couple (compte, conversation), pas sur le
        // seul compte.
        devices: { [USER_ID]: { 'socket-sur-le-noeud-B': [OTHER_CONV_ID] } },
      }),
    });
    const socket = makeSocket();

    await handler.handleTypingStart(socket, { conversationId: CONV_ID });
    await handler.handleTypingStop(socket, { conversationId: CONV_ID });

    expect(stopsBroadcastBy(socket)).toHaveLength(1);
  });

  it('ne se voit PAS frapper elle-même : la socket qui rétracte s’exclut de la lecture', async () => {
    // Sans `exceptSocketId`, la socket lirait son propre registre — elle est
    // dans sa room personnelle — et ne rétracterait JAMAIS rien. Le double rend
    // ici la socket qui pose la question, avec son registre encore chargé.
    const handler = makeHandler({
      prisma: admittingPrisma(),
      userSockets: new Map<string, Set<string>>(),
      io: makeTypingClusterIo({
        occupantKeys: [USER_ID],
        devices: { [USER_ID]: { [SOCKET_ID]: [CONV_ID] } },
      }),
    });
    const socket = makeSocket();

    await handler.handleTypingStart(socket, { conversationId: CONV_ID });
    await handler.handleTypingStop(socket, { conversationId: CONV_ID });

    expect(stopsBroadcastBy(socket)).toHaveLength(1);
  });

  describe('une lecture qui n’a rien prouvé RÉTRACTE — la dégradation est monotone', () => {
    /**
     * Un `io` dont la room PERSONNELLE est illisible et la CONVERSATION non.
     *
     * Les deux lectures devaient être séparables : `makeBrokenRoomIo` casse les
     * deux, et l'audience de frappe étant fail-CLOSED, le `stop` serait retenu
     * pour une raison qui n'est pas celle qu'on mesure — un témoin vert pour le
     * mauvais motif.
     */
    const brokenPersonalRoomIo = (failure: 'throws' | 'hangs'): TypingDeviceIO => {
      const personalPrefix = ROOMS.user('');
      const occupants = [{
        id: `socket-of-${USER_ID}`,
        rooms: new Set([`socket-of-${USER_ID}`, ROOMS.user(USER_ID), ROOMS.conversation(CONV_ID)]),
        data: {} as unknown,
      }];
      return {
        in: (room: string) => ({
          fetchSockets: () => {
            if (!room.startsWith(personalPrefix)) return Promise.resolve(occupants);
            // Jamais de `reject` sur une promesse que la course ABANDONNE : un
            // rejet sans écouteur termine le process (Node 22).
            if (failure === 'hangs') return new Promise<never>(() => { /* pend */ });
            return Promise.reject(new Error('fetchSockets de la room personnelle a TOMBÉ'));
          },
        }),
      };
    };

    it.each(['throws', 'hangs'] as const)('diffuse le stop quand la lecture %s', async (failure) => {
      const handler = makeHandler({
        prisma: admittingPrisma(),
        userSockets: new Map<string, Set<string>>(),
        io: brokenPersonalRoomIo(failure),
      });
      const socket = makeSocket();

      await handler.handleTypingStart(socket, { conversationId: CONV_ID });
      // Le cas `hangs` attend l'échéance RÉELLE du module (1 s) : des timers
      // truqués ne prouveraient pas qu'elle est armée sur le bon chemin, et
      // c'est la seule chose que ce témoin existe pour dire.
      await handler.handleTypingStop(socket, { conversationId: CONV_ID });

      // L'arbitrage du lot, écrit noir sur blanc : ce que Redis ne prouve pas
      // vaut le comportement d'AVANT ce lot. Une pastille fantôme est bornée à
      // 15 s par les trois clients ; un `stop` retenu sur une panne ne l'est
      // pas.
      expect(stopsBroadcastBy(socket)).toHaveLength(1);
    }, 15_000);
  });

  it('un appareil LOCAL qui frappe décide SEUL, sans aucune lecture de grappe', async () => {
    // La raison d'être de l'ordre des deux savoirs : la carte d'instance est le
    // seul des deux qu'une panne de Redis ne retire pas. Un lot qui l'aurait
    // remplacée par la lecture de grappe aurait régressé le cas mono-nœud sur
    // panne — c'est-à-dire la seule topologie que la production déploie.
    const fetchSockets = jest.fn<any>().mockResolvedValue([]);
    const handler = makeHandler({
      prisma: admittingPrisma(),
      userSockets: new Map([[USER_ID, new Set([SOCKET_ID, 'socket-local-2'])]]),
      // Les DEUX sockets sont authentifiées sur ce nœud : sans la seconde
      // entrée, `handleTypingStart` sortirait sur « unauthenticated socket »
      // et le témoin passerait sans qu'aucun appareil local ne frappe.
      socketToUser: new Map([[SOCKET_ID, USER_ID], ['socket-local-2', USER_ID]]),
      io: { in: () => ({ fetchSockets }) } as unknown as TypingDeviceIO,
    });
    const premier = makeSocket();
    const second = makeSocket({ id: 'socket-local-2' });

    await handler.handleTypingStart(premier, { conversationId: CONV_ID });
    await handler.handleTypingStart(second, { conversationId: CONV_ID });
    const lecturesAvant = fetchSockets.mock.calls.length;
    await handler.handleTypingStop(premier, { conversationId: CONV_ID });

    expect(stopsBroadcastBy(premier)).toHaveLength(0);
    expect(fetchSockets.mock.calls.length).toBe(lecturesAvant);
  });

  describe('le départ d’une socket', () => {
    it('interroge la grappe UNE fois pour toutes ses conversations', async () => {
      // Une socket qui frappait dans N conversations ne paie pas N allers-retours.
      // Sans le partage, poser la garde sur ce chemin en aurait fait le plus
      // cher du module.
      const personalPrefix = ROOMS.user('');
      const personalReads: string[] = [];
      const io: TypingDeviceIO = {
        in: (room: string) => ({
          fetchSockets: async () => {
            if (room.startsWith(personalPrefix)) personalReads.push(room);
            return [];
          },
        }),
      };
      const handler = makeHandler({ prisma: admittingPrisma(), io });
      const socket = makeSocket();

      await handler.handleTypingStart(socket, { conversationId: CONV_ID });
      await handler.handleTypingStart(socket, { conversationId: OTHER_CONV_ID });
      personalReads.length = 0;

      await handler.handleSocketDisconnecting(socket.id, jest.fn(), undefined, socket);

      expect(personalReads).toEqual([ROOMS.user(USER_ID)]);
    });

    it('vide son registre AVANT la lecture, pour qu’un pair qui part aussi ne se taise pas', async () => {
      // Pendant `disconnecting`, la socket est encore dans ses rooms et son sac
      // porte encore sa frappe. Deux appareils qui partent ENSEMBLE se
      // verraient frapper l'un l'autre et se tairaient tous les deux — un
      // symptôme NEUF, que ce lot aurait introduit. S'exclure soi-même de la
      // lecture n'y suffit pas : c'est le PAIR qui nous lit.
      const handler = makeHandler({ prisma: admittingPrisma(), io: makeTypingClusterIo({ occupantKeys: [USER_ID], devices: {} }) });
      const socket = makeSocket();

      await handler.handleTypingStart(socket, { conversationId: CONV_ID });
      expect((socket as any).data?.[SOCKET_TYPING]).toEqual([CONV_ID]);

      await handler.handleSocketDisconnecting(socket.id, jest.fn(), undefined, socket);

      expect((socket as any).data?.[SOCKET_TYPING]).toBeUndefined();
    });
  });
});

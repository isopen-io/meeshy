/**
 * #20817 — une socket sans sa room `user:` n'est plus admise.
 *
 * ─── CE QUE LA ROOM `user:` DÉCIDE ─────────────────────────────────────────
 *
 * Elle n'est pas seulement une adresse de livraison : c'est **la clé par
 * laquelle on EXCLUT**. `exceptSeparated` porte sur les rooms `user:`
 * (#20338, #20711), et c'est ce qui retire un lecteur séparé de TOUTES les
 * adresses d'une émission à la fois. Une socket qui n'y est pas n'est retirée
 * ni par `separated` ni par `companionSilenced` : présente dans
 * `ROOMS.post(postId)` via `post:join`, elle reçoit la charge COMMUNE —
 * contenu du compagnon bloqué compris.
 *
 * Second effet : la livraison hors ligne est gatée sur
 * `connectedUsers.has(userId)`. Une socket inscrite sans sa room `user:`
 * « a l'air en ligne », donc un message personnel peut n'être ni diffusé (pas
 * dans la room) ni enfilé (pas hors ligne).
 *
 * ─── POURQUOI UN REFUS, ET PAS UN MARQUEUR ─────────────────────────────────
 *
 * #16687 a tranché que l'échec d'une room de CONVERSATION ne retient pas
 * l'inscription : `connectedUsers` porte aussi la présence, `user:status` et
 * le nettoyage à la déconnexion, donc la retenir troquerait un défaut contre
 * trois — la réponse y est un MARQUEUR (`unreachableConversations`) que la
 * file hors ligne lit.
 *
 * Ce n'est pas transposable à la room `user:`, et la raison est un COÛT — pas
 * une impossibilité, comme ce bloc l'a d'abord écrit. Un `socket.id` EST un
 * nom de room valide pour `except()` (Socket.IO y met chaque socket au
 * connect) et le dépôt s'en sert déjà en cinq endroits : un marqueur était
 * mécaniquement possible. Il exigerait d'apprendre la soustraction aux 24
 * sites d'`except` du paquet, et ne couvrirait toujours pas les exclusions qui
 * ne sont pas encore écrites. Le refus les ferme toutes, d'un endroit.
 *
 * ─── ET CE LOT NE RÉPARE PAS UN INCIDENT ───────────────────────────────────
 *
 * `socket.join` ne peut pas rejeter avec les adaptateurs du dépôt
 * (`Adapter.addAll` est synchrone ; le `redis-adapter` ne l'override pas).
 * Ces témoins décrivent donc une admission durcie pour un adaptateur futur,
 * et c'est pour ça qu'ils doublent `join` plutôt que de mesurer une panne.
 *
 * Il ne laisse par ailleurs rien à défaire : la jonction précède
 * `_registerUser`, `markConnected` et l'annonce de présence.
 *
 * ─── ET LA ROOM `feed:` A UN AUTRE SORT ────────────────────────────────────
 *
 * Aucune exclusion ne s'ancre sur elle (mesuré : les `separated` sont composés
 * par `ROOMS.user`). C'est une adresse de livraison du fil social ; son échec
 * coûte de la fraîcheur qu'une lecture REST sert, et la socket est ADMISE.
 *
 * @jest-environment node
 */

import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import { AuthHandler } from '../AuthHandler';
import { LIVE_SID, liveSession } from '../../../services/auth/__tests__/live-session-double';
import type { Socket } from 'socket.io';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { StatusService } from '../../../services/StatusService';
import jwt from 'jsonwebtoken';

const USER_ID = 'aaaaaaaaaaaaaaaaaaaa0123';

const createMockSocket = (overrides: Record<string, unknown> = {}): Socket => ({
  id: 'socket-123',
  connected: true,
  handshake: { auth: {}, headers: {} },
  emit: jest.fn(),
  join: jest.fn(),
  leave: jest.fn(),
  on: jest.fn(),
  disconnect: jest.fn(),
  ...overrides,
} as unknown as Socket);

const createMockPrisma = (): PrismaClient => ({
  user: { findUnique: jest.fn(), update: jest.fn<any>().mockResolvedValue(undefined) },
  participant: {
    findFirst: jest.fn(),
    findUnique: jest.fn(),
    findMany: jest.fn<any>().mockResolvedValue([]),
  },
  userSession: { findFirst: jest.fn(async () => liveSession()) },
  callParticipant: { findMany: jest.fn<any>().mockResolvedValue([]) },
} as unknown as PrismaClient);

const rejectingRooms = (...prefixes: readonly string[]) =>
  jest.fn<any>().mockImplementation(async (room: string) => {
    if (prefixes.some((prefix) => room.startsWith(prefix))) throw new Error('adapter down');
  });

describe('AuthHandler — la room personnelle est une condition d admission (#20817)', () => {
  let authHandler: AuthHandler;
  let mockPrisma: PrismaClient;
  let connectedUsers: Map<string, any>;
  let markConnected: jest.Mock;

  beforeEach(() => {
    process.env.JWT_SECRET = 'test-secret-key-for-unit-tests';
    mockPrisma = createMockPrisma();
    connectedUsers = new Map();
    markConnected = jest.fn();
    authHandler = new AuthHandler({
      prisma: mockPrisma,
      statusService: {
        updateLastSeen: jest.fn(), noteHeartbeat: jest.fn(),
        markConnected, markDisconnected: jest.fn(),
      } as unknown as StatusService,
      maintenanceService: {
        updateUserOnlineStatus: jest.fn<any>().mockResolvedValue(undefined),
        updateAnonymousOnlineStatus: jest.fn<any>().mockResolvedValue(undefined),
      },
      callService: { leaveCall: jest.fn<any>().mockResolvedValue(undefined) },
      connectedUsers,
      socketToUser: new Map(),
      userSockets: new Map(),
    } as any);
    jest.spyOn(jwt, 'verify').mockReturnValue({ sid: LIVE_SID, userId: USER_ID } as any);
  });

  afterEach(() => { jest.restoreAllMocks(); });

  const registered = async (join: jest.Mock) => {
    jest.spyOn(mockPrisma.user, 'findUnique').mockResolvedValue({
      id: USER_ID, systemLanguage: 'en',
      regionalLanguage: null, customDestinationLanguage: null, deviceLocale: null,
    } as any);
    jest.spyOn((mockPrisma as any).participant, 'findMany').mockResolvedValue([{ conversationId: 'conv-aaa' }] as any);
    const socket = createMockSocket({ handshake: { auth: { token: 'valid-jwt-token' } }, join });
    await authHandler.handleTokenAuthentication(socket);
    return socket;
  };

  const guest = async (join: jest.Mock) => {
    jest.spyOn((mockPrisma as any).participant, 'findFirst').mockResolvedValue({
      id: 'anon-123', isActive: true, displayName: 'Anonymous',
      language: 'en', conversationId: 'conv-guest',
    } as any);
    const socket = createMockSocket({ handshake: { auth: { sessionToken: 'anon-session-123' } }, join });
    await authHandler.handleTokenAuthentication(socket);
    return socket;
  };

  it('REFUSE la socket inscrite dont la room `user:` a définitivement échoué', async () => {
    const socket = await registered(rejectingRooms('user:'));

    expect(connectedUsers.size).toBe(0);
    expect(socket.disconnect).toHaveBeenCalledWith(true);
  });

  /**
   * Le refus se DIT au client, et avec un code : un refus muet est
   * indiscernable d'une coupure réseau, et les trois clients ne branchent que
   * sur des codes (`SessionRefusalSocketGuard` côté Android, son miroir iOS).
   * Celui-ci n'en nomme aucun qu'un client traite aujourd'hui — il n'ordonne
   * donc ni purge ni déconnexion de compte, et la reconnexion reste celle que
   * `SocketDisconnectPolicy` réarme après une coupure décidée par le serveur.
   */
  it('dit son refus avec un code, sans ordonner de purge', async () => {
    const socket = await registered(rejectingRooms('user:'));

    expect(socket.emit).toHaveBeenCalledWith('error', expect.objectContaining({
      code: 'ROOMS_UNAVAILABLE',
    }));
  });

  /**
   * Le refus précède TOUT le reste du chemin : rien à défaire, et surtout
   * aucune présence annoncée pour une socket qu'on va fermer.
   */
  it('n annonce aucune présence et ne joint aucune conversation avant de refuser', async () => {
    const join = rejectingRooms('user:');
    await registered(join);

    expect(markConnected).not.toHaveBeenCalled();
    expect(join.mock.calls.filter(([room]) => String(room).startsWith('conversation:'))).toEqual([]);
  });

  /**
   * Le cas NOMINAL, et il n'est pas décoratif : sans lui, les témoins
   * ci-dessus ne distinguent pas « refuse toujours » de « refuse juste ».
   */
  it('admet la socket quand les deux rooms personnelles sont rejointes', async () => {
    const socket = await registered(jest.fn<any>().mockResolvedValue(undefined));

    expect(connectedUsers.size).toBe(1);
    expect(socket.disconnect).not.toHaveBeenCalled();
  });

  /**
   * La room de FIL a un autre sort, écrit : aucune exclusion ne s'y ancre.
   * La confondre avec la room `user:` refuserait une socket dont la clé
   * d'exclusion est pourtant en place.
   */
  it('ADMET la socket dont seule la room `feed:` a échoué', async () => {
    const socket = await registered(rejectingRooms('feed:'));

    expect(connectedUsers.size).toBe(1);
    expect(socket.disconnect).not.toHaveBeenCalled();
  });

  /**
   * La porte INVITÉE joint la même room personnelle, pour la même raison
   * (`ROOMS.user(participant.id)`), et son `try/catch` autour d'un `join`
   * SIMPLE attrapait bien le rejet — pour l'inscrire quand même. L'admission
   * se décide donc pareil aux deux portes.
   */
  it('REFUSE l invité dont la room `user:` a définitivement échoué', async () => {
    const socket = await guest(rejectingRooms('user:'));

    expect(connectedUsers.size).toBe(0);
    expect(socket.disconnect).toHaveBeenCalledWith(true);
  });

  it('admet l invité dont la room `user:` est rejointe', async () => {
    const socket = await guest(jest.fn<any>().mockResolvedValue(undefined));

    expect(connectedUsers.size).toBe(1);
    expect(socket.disconnect).not.toHaveBeenCalled();
  });
});

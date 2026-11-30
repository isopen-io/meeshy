/**
 * Fabriques partagées des suites de `StatusHandler`.
 *
 * Extraites de `StatusHandler.test.ts`, déjà hors budget (#4531) : un fichier
 * hors budget ne gagne pas de lignes, on extrait d'abord, on ajoute ensuite.
 */
import { jest } from '@jest/globals';
import type { Socket } from 'socket.io';
import { ROOMS } from '@meeshy/shared/types/socketio-events';

import { StatusHandler } from '../StatusHandler';
import type { ConversationRoomIO } from '../../conversationRoomOccupants';

export const CONV_ID = '507f1f77bcf86cd799439011';
export const USER_ID = '507f1f77bcf86cd799439012';
export const SOCKET_ID = 'socket-abc';

export function makePrisma(overrides: Record<string, any> = {}): any {
  return {
    conversation: {
      findUnique: jest.fn<any>().mockResolvedValue({ id: CONV_ID, identifier: 'test-conv' }),
      ...(overrides.conversation ?? {}),
    },
    participant: {
      findUnique: jest.fn<any>().mockResolvedValue(null),
      // Backs `_getBlockedSocketIdsInRoom`'s room-membership lookup — empty by
      // default (no other online participants → no blocking check needed).
      findMany: jest.fn<any>().mockResolvedValue([]),
      ...(overrides.participant ?? {}),
    },
    user: {
      findUnique: jest.fn<any>().mockResolvedValue(null),
      findMany: jest.fn<any>().mockResolvedValue([]),
      ...(overrides.user ?? {}),
    },
  };
}

export function makeSocket(overrides: Record<string, any> = {}): Socket {
  // `socket.to(room)` returns a chainable object exposing both a direct
  // `.emit` (no exclusions) and `.except(socketIds).emit` (blocked viewers
  // excluded) — mirrors the real Socket.IO BroadcastOperator API.
  return {
    id: SOCKET_ID,
    // `leave` : la room est une AUTORISATION MISE EN CACHE, et `typing:start`
    // est le seul site qui repaie la vérification d'appartenance à chaque
    // événement — donc le seul qui puisse la révoquer sans coût (#5947).
    leave: jest.fn<any>().mockResolvedValue(undefined),
    to: jest.fn<any>().mockReturnValue({
      emit: jest.fn(),
      except: jest.fn<any>().mockReturnValue({ emit: jest.fn() }),
    }),
    emit: jest.fn(),
    ...overrides,
  } as unknown as Socket;
}

/**
 * L'`io` que l'audience de frappe interroge (#21081) : une room de conversation
 * occupée par les clés passées.
 *
 * Chaque socket y porte sa room PERSONNELLE, parce que c'est là que l'audience
 * lit l'identité d'un occupant — `admitPersonalRooms` (#20817) refusant toute
 * socket qui n'a pas pu rejoindre la sienne. Un double qui l'omettrait
 * rendrait `'unproven'`, donc tairait la frappe.
 */
export function makeRoomIo(occupantKeys: readonly string[]): ConversationRoomIO {
  const sockets = occupantKeys.map((key) => ({
    id: `socket-of-${key}`,
    rooms: new Set([`socket-of-${key}`, ROOMS.user(key), ROOMS.conversation(CONV_ID)]),
  }));
  return { in: () => ({ fetchSockets: async () => sockets }) };
}

/** Un `io` dont la lecture de room TOMBE — le chemin fail-closed du verdict. */
export function makeBrokenRoomIo(error = new Error('fetchSockets failed')): ConversationRoomIO {
  return { in: () => ({ fetchSockets: async () => { throw error; } }) };
}

/**
 * Un `io` dont la lecture de room ne SETTLE JAMAIS — Redis indisponible
 * (constat C1 de l'audit adversarial).
 *
 * C'est le troisième état d'une promesse, et le seul qu'aucun `catch` ne
 * nomme : `fetchSockets()` attend un `PUBSUB NUMSUB` que la file hors-ligne
 * d'ioredis garde indéfiniment (`maxRetriesPerRequest: null`). Mesuré encore
 * `pending` à 14 s sur un vrai `redis-server` tué en cours de route.
 */
export function makeHangingRoomIo(): ConversationRoomIO {
  // Jamais résolue — et c'est volontairement une promesse SANS `reject` : la
  // course l'abandonne, et une promesse abandonnée qui rejetterait plus tard
  // terminerait le process (Node 22, `--unhandled-rejections=throw`).
  return { in: () => ({ fetchSockets: () => new Promise(() => { /* pend */ }) }) };
}

export function makeStatusService() {
  return { updateLastSeen: jest.fn() };
}

export function makePrivacyService(shouldShow = true) {
  return {
    shouldShowTypingIndicator: jest.fn<any>().mockResolvedValue(shouldShow),
  };
}

export function makeConnectedUsers(userId = USER_ID, isAnonymous = false) {
  const users = new Map();
  users.set(userId, {
    id: userId,
    socketId: SOCKET_ID,
    isAnonymous,
    language: 'fr',
    resolvedLanguages: ['fr'],
  });
  return users;
}

export const BLOCKED_VIEWER_ID = 'blocked-viewer-id';
export const BLOCKED_SOCKET_ID = 'socket-blocked-viewer';

/**
 * A room where `BLOCKED_VIEWER_ID` is an online co-participant who has
 * blocked (or been blocked by) the typing user `USER_ID`. Mirrors the fixture
 * shape `getBlockedUserIdsAmong` expects: `prisma.user.findMany` simulates the
 * "candidate blocked me" direction (viewer → typer).
 */
export function makeBlockedScenario() {
  const connectedUsers = makeConnectedUsers();
  connectedUsers.set(BLOCKED_VIEWER_ID, {
    id: BLOCKED_VIEWER_ID,
    socketId: BLOCKED_SOCKET_ID,
    isAnonymous: false,
    language: 'en',
    resolvedLanguages: ['en'],
  });
  const userSockets = new Map([[BLOCKED_VIEWER_ID, new Set([BLOCKED_SOCKET_ID])]]);
  const dbUser = { id: USER_ID, username: 'alice', firstName: null, lastName: null, displayName: 'Alice' };
  const prisma = makePrisma({
    user: {
      findUnique: jest.fn<any>().mockResolvedValue(dbUser),
      findMany: jest.fn<any>().mockResolvedValue([{ id: BLOCKED_VIEWER_ID }]),
    },
    participant: {
      findMany: jest.fn<any>().mockResolvedValue([{ userId: BLOCKED_VIEWER_ID }]),
    },
  });
  return { connectedUsers, userSockets, prisma };
}

/**
 * Les options de `makeHandler`, NOMMÉES — et non `Record<string, any>`
 * (constat C7 de l'audit adversarial).
 *
 * Sous un `any`, une option mal orthographiée (`prismaa`, `iO`) compile et
 * retombe en SILENCE sur le défaut `io: makeRoomIo([...connectedUsers.keys()])`
 * — c'est-à-dire sur la topologie que ce lot existe justement à distinguer de
 * la vraie. La règle du dépôt le dit : « un `any` au site d'appel annule les
 * lois de type qu'il traverse ».
 */
export type MakeHandlerOptions = {
  readonly prisma?: any;
  readonly statusService?: any;
  readonly privacyPreferencesService?: any;
  readonly connectedUsers?: Map<string, any>;
  readonly socketToUser?: Map<string, string>;
  readonly userSockets?: Map<string, Set<string>>;
  readonly io?: ConversationRoomIO;
};

export function makeHandler({
  prisma = makePrisma(),
  statusService = makeStatusService(),
  privacyPreferencesService = makePrivacyService(),
  connectedUsers = makeConnectedUsers(),
  socketToUser = new Map([[SOCKET_ID, USER_ID]]),
  userSockets = new Map<string, Set<string>>(),
  io,
}: MakeHandlerOptions = {}) {
  return new StatusHandler({
    // La TOPOLOGIE par défaut de ces fabriques : UN nœud, et tout connecté
    // occupe la room — ce qui garde aux suites d'avant #21081 le sens qu'elles
    // avaient, où « connecté » et « dans la room » se confondaient. Une suite
    // qui veut la distinction (un occupant d'un AUTRE nœud, absent des cartes
    // de processus) passe son propre `io`.
    io: io ?? makeRoomIo([...connectedUsers.keys()]),
    prisma,
    statusService: statusService as any,
    privacyPreferencesService: privacyPreferencesService as any,
    connectedUsers,
    socketToUser,
    userSockets,
  });
}

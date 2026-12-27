/**
 * CE QUE LA SOCKET APPREND EN S'AUTHENTIFIANT (#26645, #26647, #26650).
 *
 * - `authenticated.capabilities` annonce `auto-delivery` quand CETTE passerelle
 *   marque elle-même « remis » ce qu'elle livre — donc seulement quand elle est
 *   attestée seule : la remise automatique lit une table de connexions locale au
 *   processus, et à deux passerelles un destinataire servi par l'autre n'y est pas.
 * - `notification:counts` part vers elle seule, pour un compte enregistré.
 * - `presence:app-state` rend un accusé une fois l'état appliqué.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
  },
  notificationLogger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

jest.mock('../../../utils/session-token', () => ({
  hashSessionToken: (t: string) => `hash:${t}`,
}));

class MockTokenExpiredError extends Error {}
jest.mock('jsonwebtoken', () => ({
  default: { verify: jest.fn(), TokenExpiredError: MockTokenExpiredError },
  verify: jest.fn(),
  TokenExpiredError: MockTokenExpiredError,
}));

jest.mock('../../../middleware/validation', () => ({
  validateSocketEvent: jest.fn(),
}));

import jwt from 'jsonwebtoken';
import { SERVER_CAPABILITIES, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { validateSocketEvent } from '../../../middleware/validation';
import { AuthHandler } from '../../../socketio/handlers/AuthHandler';
import { setSoleInstanceWitness } from '../../../socketio/serverCapabilities';
import { setSharedNotificationService } from '../../../services/notifications/notification-service-registry';
import { LIVE_SID, liveSession } from '../../../services/auth/__tests__/live-session-double';

const USER = 'aaaaaaaaaaaaaaaaaaaaaaa1';

function makeSocket(id = 'sock-1') {
  return {
    id,
    emit: jest.fn<any>(),
    join: jest.fn<any>(),
    on: jest.fn<any>(),
    disconnect: jest.fn<any>(),
    connected: true,
    handshake: { auth: {}, headers: {} },
  } as any;
}

function makeHandler() {
  const prisma = {
    user: {
      findUnique: jest.fn<any>().mockResolvedValue({ id: USER, systemLanguage: 'fr', regionalLanguage: null, customDestinationLanguage: null, deviceLocale: null }),
      update: jest.fn<any>().mockResolvedValue(undefined),
    },
    participant: {
      findFirst: jest.fn<any>().mockResolvedValue({ id: 'p-1', displayName: 'Invité', language: 'fr', conversationId: 'conv-1', isActive: true }),
      findMany: jest.fn<any>().mockResolvedValue([]),
    },
    userSession: { findFirst: jest.fn<any>().mockResolvedValue(liveSession()) },
    callParticipant: { findMany: jest.fn<any>().mockResolvedValue([]) },
  };
  return new AuthHandler({
    prisma,
    statusService: { markConnected: jest.fn(), markDisconnected: jest.fn(), updateLastSeen: jest.fn(), noteHeartbeat: jest.fn() },
    maintenanceService: {
      updateUserOnlineStatus: jest.fn<any>().mockResolvedValue(undefined),
      updateAnonymousOnlineStatus: jest.fn<any>().mockResolvedValue(undefined),
    },
    callService: { leaveCall: jest.fn<any>().mockResolvedValue(undefined) },
    connectedUsers: new Map(),
    socketToUser: new Map(),
    userSockets: new Map(),
  } as any);
}

const presents = (data: { token?: string; sessionToken?: string }) =>
  (validateSocketEvent as jest.MockedFunction<any>).mockReturnValue({ success: true, data });

const authenticatedCharge = (socket: any) =>
  socket.emit.mock.calls.find(([event]: [string]) => event === SERVER_EVENTS.AUTHENTICATED)?.[1];

async function authenticate(socket: any, credential: { token?: string; sessionToken?: string } = { token: 'my.jwt.token' }) {
  presents(credential);
  const handler = makeHandler();
  await handler.handleManualAuthentication(socket, credential);
  return handler;
}

beforeEach(() => {
  process.env.JWT_SECRET = 'test-secret';
  (jwt.verify as jest.MockedFunction<any>).mockReturnValue({ userId: USER, sid: LIVE_SID });
});

afterEach(() => {
  delete process.env.JWT_SECRET;
  setSoleInstanceWitness(undefined);
  setSharedNotificationService(undefined);
});

describe('authenticated.capabilities — la remise automatique', () => {
  it('est annoncée à un compte quand la passerelle est attestée seule', async () => {
    setSoleInstanceWitness({ isSoleInstance: () => true });
    const socket = makeSocket();
    await authenticate(socket);
    expect(authenticatedCharge(socket).capabilities).toEqual([SERVER_CAPABILITIES.autoDelivery]);
  });

  it('est annoncée à un invité sous la même condition', async () => {
    setSoleInstanceWitness({ isSoleInstance: () => true });
    const socket = makeSocket();
    await authenticate(socket, { sessionToken: 'tok-1' });
    expect(authenticatedCharge(socket).capabilities).toEqual([SERVER_CAPABILITIES.autoDelivery]);
  });

  it('n’est pas annoncée à plusieurs passerelles : le client garde son accusé', async () => {
    setSoleInstanceWitness({ isSoleInstance: () => false });
    const socket = makeSocket();
    await authenticate(socket);
    expect(authenticatedCharge(socket)).toMatchObject({ success: true });
    expect(authenticatedCharge(socket)).not.toHaveProperty('capabilities');
  });

  it('n’est pas annoncée sans témoin d’instance unique', async () => {
    const socket = makeSocket();
    await authenticate(socket);
    expect(authenticatedCharge(socket)).not.toHaveProperty('capabilities');
  });
});

describe('notification:counts — le compteur de la cloche à la connexion', () => {
  it('est demandé pour LA socket d’un compte, après `authenticated`', async () => {
    const socket = makeSocket();
    const greet = jest.fn<any>().mockImplementation(async () => {
      expect(authenticatedCharge(socket)).toBeDefined();
    });
    setSharedNotificationService({ counts: { greet } } as any);
    await authenticate(socket);
    expect(greet).toHaveBeenCalledTimes(1);
    expect(greet).toHaveBeenCalledWith(USER, socket);
  });

  it('n’est jamais demandé pour un invité', async () => {
    const greet = jest.fn<any>().mockResolvedValue(undefined);
    setSharedNotificationService({ counts: { greet } } as any);
    await authenticate(makeSocket(), { sessionToken: 'tok-1' });
    expect(greet).not.toHaveBeenCalled();
  });
});

describe('presence:app-state — l’accusé', () => {
  it('rend `{ success: true }` une fois l’état appliqué', async () => {
    const socket = makeSocket();
    const handler = await authenticate(socket);
    const ack = jest.fn();
    await handler.handleAppState(socket, { foreground: true }, ack);
    expect(ack).toHaveBeenCalledTimes(1);
    expect(ack).toHaveBeenCalledWith({ success: true });
  });

  it('refuse une socket non authentifiée : le client garde son chemin actuel', async () => {
    const ack = jest.fn();
    await makeHandler().handleAppState(makeSocket(), { foreground: true }, ack);
    expect(ack.mock.calls).toEqual([[{ success: false, code: 'NOT_AUTHENTICATED' }]]);
  });

  it('refuse une charge qui ne déclare rien', async () => {
    const socket = makeSocket();
    const handler = await authenticate(socket);
    const ack = jest.fn();
    await handler.handleAppState(socket, {}, ack);
    expect(ack.mock.calls).toEqual([[{ success: false, code: 'INVALID_PAYLOAD' }]]);
  });

  it('accepte l’appel d’un client antérieur, sans rappel', async () => {
    const socket = makeSocket();
    const handler = await authenticate(socket);
    await expect(handler.handleAppState(socket, { foreground: false })).resolves.toBeUndefined();
  });
});

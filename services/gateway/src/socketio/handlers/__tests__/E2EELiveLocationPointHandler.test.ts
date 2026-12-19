/**
 * `e2ee:send-live-location-point` (#24660) : le même juge que la route de
 * secours, la session de la SOCKET (jamais celle que la charge déclarerait),
 * l'écart Sesame à plat, et un seau à part de celui des signaux.
 */
import { E2EE_ERROR_CODES, LIBSIGNAL_PROTOCOL } from '@meeshy/shared/types/e2ee-directory';
import { E2EE_LIVE_LOCATION_CAPABILITY, type E2EELiveLocationPointAck } from '@meeshy/shared/types/e2ee-live-location-relay';
import { CLIENT_EVENTS } from '@meeshy/shared/types/socketio-events';
import { createE2EELiveLocationRelay, type LiveLocationPointDelivery } from '../../../services/e2ee/E2EELiveLocationRelay';
import { createFakeE2EEStore } from '../../../services/e2ee/__tests__/fake-e2ee-store';
import { getSocketRateLimiter } from '../../../utils/socket-rate-limiter';
import { E2EE_SIGNAL_SOCKET_RATE_LIMIT } from '../E2EESignalHandler';
import {
  E2EE_LIVE_LOCATION_POINT_SOCKET_RATE_LIMIT,
  e2eeLiveLocationPointHandlerDeps,
  handleE2EELiveLocationPoint,
  listenE2EELiveLocationPoints,
  type LiveLocationPointCaller,
} from '../E2EELiveLocationPointHandler';
import { SEALED_POINT } from '../../../services/e2ee/__tests__/sealed-point-fixture';

const ALICE = 'a1'.repeat(12);
const BOB = 'b2'.repeat(12);
const CONVERSATION = 'f6'.repeat(12);
const ALICE_SESSION = 'c3'.repeat(12);

function seeded() {
  const store = createFakeE2EEStore();
  store.collections.E2EEDevice.insert({ userId: ALICE, deviceId: 1, registrationId: 101, sessionId: ALICE_SESSION, identityKey: 'ik', platform: 'ios', capabilities: [E2EE_LIVE_LOCATION_CAPABILITY] });
  store.collections.E2EEDevice.insert({ userId: BOB, deviceId: 1, registrationId: 201, sessionId: 'd4'.repeat(12), identityKey: 'ik', platform: 'ios', capabilities: [E2EE_LIVE_LOCATION_CAPABILITY] });
  store.collections.Conversation.insert({ id: CONVERSATION, encryptionMode: 'e2ee' });
  store.collections.Participant.insert({ conversationId: CONVERSATION, userId: ALICE });
  store.collections.Participant.insert({ conversationId: CONVERSATION, userId: BOB });
  const delivered: LiveLocationPointDelivery[] = [];
  const points = createE2EELiveLocationRelay({ prisma: store.prisma as never, deliver: (d) => delivered.push(...d), blockedBetween: async () => false });
  return { store, points, delivered };
}

const socketOf = (sessionId: string | undefined) => {
  const listeners = new Map<string, (data: unknown, ack?: (response: E2EELiveLocationPointAck) => void) => void>();
  return {
    id: 'socket-1',
    data: sessionId ? { sessionId } : {},
    on: (event: string, listener: (data: unknown, ack?: (response: E2EELiveLocationPointAck) => void) => void) => listeners.set(event, listener),
    emitFromClient: (event: string, data: unknown) =>
      new Promise<E2EELiveLocationPointAck>((resolve) => listeners.get(event)?.(data, resolve)),
  };
};

const payload = (overrides: Record<string, unknown> = {}) => ({
  conversationId: CONVERSATION,
  protocol: LIBSIGNAL_PROTOCOL,
  senderDeviceId: 1,
  body: SEALED_POINT,
  recipients: [{ userId: BOB, deviceId: 1, registrationId: 201 }],
  ...overrides,
});

const alice = (): LiveLocationPointCaller => ({ userId: ALICE, isAnonymous: false });

describe('e2ee:send-live-location-point', () => {
  it("remet le point de l'appareil lié à la session de la socket, sans rien ranger, et accuse le compte adressé", async () => {
    const { store, points, delivered } = seeded();
    const socket = socketOf(ALICE_SESSION);
    listenE2EELiveLocationPoints(socket, { points, callerOf: alice });

    const ack = await socket.emitFromClient(CLIENT_EVENTS.E2EE_SEND_LIVE_LOCATION_POINT, payload());

    expect(ack).toEqual({ success: true, data: { recipients: 1 } });
    expect(delivered.map((delivery) => delivery.recipient.userId)).toEqual([BOB]);
    expect(store.collections.MessageEnvelope.rows).toHaveLength(0);
  });

  it("refuse une socket sans session d'appareil, un invité, une charge invalide et une clé privée glissée", async () => {
    const { points, delivered } = seeded();

    const withoutSession = await handleE2EELiveLocationPoint(socketOf(undefined), payload(), { points, callerOf: alice });
    const guest = await handleE2EELiveLocationPoint(socketOf(ALICE_SESSION), payload(), { points, callerOf: () => ({ userId: 'x', isAnonymous: true }) });
    const malformed = await handleE2EELiveLocationPoint(socketOf(ALICE_SESSION), payload({ conversationId: 'nope' }), { points, callerOf: alice });
    const privateKey = await handleE2EELiveLocationPoint(socketOf(ALICE_SESSION), payload({ privateKey: 'AAAA' }), { points, callerOf: alice });

    expect([withoutSession.code, guest.code, malformed.code, privateKey.code]).toEqual([
      E2EE_ERROR_CODES.DEVICE_NOT_BOUND,
      E2EE_ERROR_CODES.DEVICE_NOT_BOUND,
      E2EE_ERROR_CODES.ENVELOPES_INVALID,
      E2EE_ERROR_CODES.ENVELOPES_INVALID,
    ]);
    expect(delivered).toHaveLength(0);
  });

  it("lit la session de la SOCKET, jamais celle que la charge déclarerait : une autre session ne s'approprie pas l'appareil d'Alice", async () => {
    const { points, delivered } = seeded();

    const ack = await handleE2EELiveLocationPoint(socketOf('ee'.repeat(12)), payload({ sessionId: ALICE_SESSION }), { points, callerOf: alice });

    expect(ack).toMatchObject({ success: false, code: E2EE_ERROR_CODES.DEVICE_NOT_BOUND });
    expect(delivered).toHaveLength(0);
  });

  it("porte à plat l'écart Sesame", async () => {
    const { points } = seeded();

    const ack = await handleE2EELiveLocationPoint(
      socketOf(ALICE_SESSION),
      payload({ recipients: [{ userId: BOB, deviceId: 1, registrationId: 999 }] }),
      { points, callerOf: alice },
    );

    expect(ack).toMatchObject({ success: false, code: E2EE_ERROR_CODES.DEVICES_MISMATCH, stale: [{ userId: BOB, deviceId: 1 }] });
  });

  it('refuse au-delà de la cadence, sans rien remettre', async () => {
    const { points, delivered } = seeded();

    const ack = await handleE2EELiveLocationPoint(socketOf(ALICE_SESSION), payload(), { points, callerOf: alice, withinRate: async () => false });

    expect(ack).toMatchObject({ success: false, code: 'RATE_LIMIT_EXCEEDED' });
    expect(delivered).toHaveLength(0);
  });

  it('le câblage de production compte les points dans leur propre seau, plus étroit que celui des signaux', async () => {
    const { store } = seeded();
    const checkLimit = jest.spyOn(getSocketRateLimiter(), 'checkLimit').mockResolvedValue(true);
    const deps = e2eeLiveLocationPointHandlerDeps({ prisma: store.prisma as never, socketToUser: new Map(), connectedUsers: new Map() });

    await deps.withinRate?.(ALICE);

    expect(checkLimit.mock.calls).toEqual([[ALICE, E2EE_LIVE_LOCATION_POINT_SOCKET_RATE_LIMIT]]);
    expect(E2EE_LIVE_LOCATION_POINT_SOCKET_RATE_LIMIT.keyPrefix).not.toBe(E2EE_SIGNAL_SOCKET_RATE_LIMIT.keyPrefix);
    expect(E2EE_LIVE_LOCATION_POINT_SOCKET_RATE_LIMIT.maxRequests).toBe(120);
    checkLimit.mockRestore();
  });
});

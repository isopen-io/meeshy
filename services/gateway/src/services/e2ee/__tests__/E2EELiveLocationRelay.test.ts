/**
 * LE RELAIS DES POINTS DE POSITION EN DIRECT CHIFFRÉS (#24660, lot 2) : un corps
 * Sender Keys pour tous, la liste exacte des appareils (Sesame), les admissions
 * de tout signal, et une remise en temps réel aux seuls appareils capables. Rien
 * n'est rangé, personne n'est réveillé, et une enveloppe par paire n'est jamais
 * touchée : c'est ce qui laisse les sessions libsignal intactes.
 */
import { E2EE_ERROR_CODES, LIBSIGNAL_PROTOCOL } from '@meeshy/shared/types/e2ee-directory';
import {
  E2EE_LIVE_LOCATION_CAPABILITY,
  type E2EELiveLocationPointRequest,
} from '@meeshy/shared/types/e2ee-live-location-relay';
import { E2eeRelayRefusedError } from '../e2ee-relay-errors';
import { createE2EELiveLocationRelay, type LiveLocationPointDelivery } from '../E2EELiveLocationRelay';
import { createFakeE2EEStore } from './fake-e2ee-store';
import { SEALED_POINT } from './sealed-point-fixture';

const ALICE = 'a1'.repeat(12);
const BOB = 'b2'.repeat(12);
const MALLORY = 'e5'.repeat(12);
const CONVERSATION = 'f6'.repeat(12);
const CLEAR_CONVERSATION = 'f7'.repeat(12);
const ALICE_SESSION = 'c3'.repeat(12);
const MALLORY_SESSION = 'ee'.repeat(12);
const NOW = new Date('2026-12-19T12:00:00.000Z');
const CAPABLE = [E2EE_LIVE_LOCATION_CAPABILITY];

type Device = { readonly userId: string; readonly deviceId: number; readonly registrationId: number; readonly capabilities?: readonly string[] };

const sessionOf = (userId: string, deviceId: number, registrationId: number): string => {
  if (userId === ALICE && deviceId === 1) return ALICE_SESSION;
  if (userId === MALLORY) return MALLORY_SESSION;
  return `${deviceId}${registrationId}`.padEnd(24, '0');
};

const DEFAULT_DEVICES: readonly Device[] = [
  { userId: ALICE, deviceId: 1, registrationId: 101, capabilities: CAPABLE },
  { userId: ALICE, deviceId: 2, registrationId: 102, capabilities: CAPABLE },
  { userId: BOB, deviceId: 1, registrationId: 201, capabilities: CAPABLE },
];

function seeded(options: { readonly devices?: readonly Device[]; readonly blocked?: boolean } = {}) {
  const store = createFakeE2EEStore();
  (options.devices ?? DEFAULT_DEVICES).forEach(({ userId, deviceId, registrationId, capabilities }) =>
    store.collections.E2EEDevice.insert({
      userId,
      deviceId,
      registrationId,
      sessionId: sessionOf(userId, deviceId, registrationId),
      identityKey: 'ik',
      platform: 'ios',
      ...(capabilities === undefined ? {} : { capabilities: [...capabilities] }),
    }),
  );
  store.collections.Conversation.insert({ id: CONVERSATION, encryptionMode: 'e2ee', type: 'direct' });
  store.collections.Conversation.insert({ id: CLEAR_CONVERSATION, encryptionMode: 'server', type: 'direct' });
  [CONVERSATION, CLEAR_CONVERSATION].forEach((conversationId) => {
    store.collections.Participant.insert({ conversationId, userId: ALICE });
    store.collections.Participant.insert({ conversationId, userId: BOB });
  });
  const delivered: LiveLocationPointDelivery[] = [];
  const relay = createE2EELiveLocationRelay({
    prisma: store.prisma as never,
    deliver: (deliveries) => delivered.push(...deliveries),
    blockedBetween: async () => options.blocked ?? false,
    now: () => NOW,
  });
  return { store, relay, delivered };
}

const recipient = (userId: string, deviceId: number, registrationId: number) => ({ userId, deviceId, registrationId });

const point = (overrides: Partial<E2EELiveLocationPointRequest> = {}): E2EELiveLocationPointRequest => ({
  protocol: LIBSIGNAL_PROTOCOL,
  senderDeviceId: 1,
  body: SEALED_POINT,
  recipients: [recipient(ALICE, 2, 102), recipient(BOB, 1, 201)],
  unapprovedOwnDevices: [],
  ...overrides,
});

const send = (
  relay: ReturnType<typeof seeded>['relay'],
  request: E2EELiveLocationPointRequest,
  options: { readonly conversationId?: string; readonly senderUserId?: string; readonly sessionId?: string } = {},
) =>
  relay.relay({
    conversationId: options.conversationId ?? CONVERSATION,
    senderUserId: options.senderUserId ?? ALICE,
    sessionId: options.sessionId ?? ALICE_SESSION,
    request,
  });

const refusalOf = async (promise: Promise<unknown>): Promise<E2eeRelayRefusedError> => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof E2eeRelayRefusedError) return error;
    throw error;
  }
  throw new Error('refus attendu');
};

describe('un point de position chiffré', () => {
  it('part en temps réel, le même corps à chaque appareil adressé, sans rien ranger', async () => {
    const { store, relay, delivered } = seeded();

    const relayed = await send(relay, point());

    expect(relayed).toEqual({ recipients: 2 });
    expect(store.collections.MessageEnvelope.rows).toHaveLength(0);
    expect(delivered).toEqual([
      {
        recipient: recipient(ALICE, 2, 102),
        point: { conversationId: CONVERSATION, senderUserId: ALICE, senderDeviceId: 1, body: SEALED_POINT, relayedAt: NOW.toISOString() },
      },
      {
        recipient: recipient(BOB, 1, 201),
        point: { conversationId: CONVERSATION, senderUserId: ALICE, senderDeviceId: 1, body: SEALED_POINT, relayedAt: NOW.toISOString() },
      },
    ]);
  });

  it('n’atteint QUE les appareils qui déclarent la capacité, mais rend le compte des appareils adressés', async () => {
    const { relay, delivered } = seeded({
      devices: [
        { userId: ALICE, deviceId: 1, registrationId: 101, capabilities: CAPABLE },
        { userId: ALICE, deviceId: 2, registrationId: 102, capabilities: ['device-trust-v1'] },
        { userId: BOB, deviceId: 1, registrationId: 201 },
        { userId: BOB, deviceId: 2, registrationId: 202, capabilities: ['device-trust-v1', ...CAPABLE] },
      ],
    });

    const relayed = await send(relay, point({ recipients: [recipient(ALICE, 2, 102), recipient(BOB, 1, 201), recipient(BOB, 2, 202)] }));

    expect(relayed.recipients).toBe(3);
    expect(delivered.map((delivery) => delivery.recipient)).toEqual([recipient(BOB, 2, 202)]);
  });

  it('respecte l’exclusion de mes appareils non approuvés', async () => {
    const { relay, delivered } = seeded();

    await send(relay, point({ recipients: [recipient(BOB, 1, 201)], unapprovedOwnDevices: [2] }));

    expect(delivered.map((delivery) => delivery.recipient)).toEqual([recipient(BOB, 1, 201)]);
  });

  it('refuse 409 une liste qui n’est pas l’annuaire (Sesame), en disant ce qui manque', async () => {
    const { relay, delivered } = seeded();

    const error = await refusalOf(send(relay, point({ recipients: [recipient(BOB, 1, 201)] })));

    expect([error.status, error.code]).toEqual([409, E2EE_ERROR_CODES.DEVICES_MISMATCH]);
    expect(error.mismatch?.missing).toEqual([{ userId: ALICE, deviceId: 2 }]);
    expect(delivered).toHaveLength(0);
  });

  it('refuse 409 une conversation qui n’est pas chiffrée de bout en bout', async () => {
    const { relay, delivered } = seeded();

    const error = await refusalOf(send(relay, point(), { conversationId: CLEAR_CONVERSATION }));

    expect([error.status, error.code]).toEqual([409, E2EE_ERROR_CODES.REGIME_CHANGED]);
    expect(delivered).toHaveLength(0);
  });

  it('refuse 403 un non-membre, même quand il adresse exactement les appareils des membres', async () => {
    const { relay, delivered } = seeded({
      devices: [...DEFAULT_DEVICES, { userId: MALLORY, deviceId: 1, registrationId: 301, capabilities: CAPABLE }],
    });

    const error = await refusalOf(
      send(relay, point({ recipients: [recipient(ALICE, 1, 101), recipient(ALICE, 2, 102), recipient(BOB, 1, 201)] }), {
        senderUserId: MALLORY,
        sessionId: MALLORY_SESSION,
      }),
    );

    expect([error.status, error.code]).toEqual([403, E2EE_ERROR_CODES.SIGNAL_FORBIDDEN]);
    expect(delivered).toHaveLength(0);
  });

  it('refuse 403 un point vers une conversation fermée', async () => {
    const { store, relay, delivered } = seeded();
    const conversation = store.collections.Conversation.rows.find((row) => row.id === CONVERSATION);
    if (conversation) conversation.closedAt = new Date();

    const error = await refusalOf(send(relay, point()));

    expect([error.status, error.code]).toEqual([403, E2EE_ERROR_CODES.SIGNAL_FORBIDDEN]);
    expect(delivered).toHaveLength(0);
  });

  it('refuse 403 un tête-à-tête bloqué', async () => {
    const { relay, delivered } = seeded({ blocked: true });

    const error = await refusalOf(send(relay, point()));

    expect([error.status, error.code]).toEqual([403, E2EE_ERROR_CODES.SIGNAL_FORBIDDEN]);
    expect(delivered).toHaveLength(0);
  });

  it('refuse 403 un appareil émetteur que la session ne lie pas', async () => {
    const { relay, delivered } = seeded();

    const error = await refusalOf(send(relay, point(), { sessionId: 'ab'.repeat(12) }));

    expect([error.status, error.code]).toEqual([403, E2EE_ERROR_CODES.DEVICE_NOT_BOUND]);
    expect(delivered).toHaveLength(0);
  });
});

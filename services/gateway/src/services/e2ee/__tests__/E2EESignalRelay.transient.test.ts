/**
 * LA REMISE TRANSITOIRE (#24660, lot 2) : un point de position en direct chiffré
 * passe par le relais des signaux, mêmes admissions (membre, régime, fil fermé,
 * blocage, Sesame exact, appareil de la session), mais il n'est JAMAIS rangé — il
 * part en temps réel, sous un identifiant neuf, aux seuls appareils qui déclarent
 * savoir le lire. Un client antérieur le rangerait en signal inconnu pendant
 * 37 jours : la passerelle le lui retient, comme à un appareil hors ligne.
 */
import { E2EE_ERROR_CODES, LIBSIGNAL_PROTOCOL } from '@meeshy/shared/types/e2ee-directory';
import {
  E2EE_LIVE_LOCATION_CAPABILITY,
  E2EE_TRANSIENT_SIGNAL_BODY_MAX,
  type E2EESignalRelayRequest,
} from '@meeshy/shared/types/e2ee-signals';
import type { EnvelopeDelivery } from '../E2EEEnvelopeRelay';
import { E2eeRelayRefusedError } from '../e2ee-relay-errors';
import { createE2EESignalRelay } from '../E2EESignalRelay';
import { createFakeE2EEStore } from './fake-e2ee-store';

const ALICE = 'a1'.repeat(12);
const BOB = 'b2'.repeat(12);
const CONVERSATION = 'f6'.repeat(12);
const CLEAR_CONVERSATION = 'f7'.repeat(12);
const MALLORY = 'e5'.repeat(12);
const ALICE_SESSION = 'c3'.repeat(12);
const MALLORY_SESSION = 'ee'.repeat(12);
const NOW = new Date('2026-12-19T12:00:00.000Z');

type Device = { readonly userId: string; readonly deviceId: number; readonly registrationId: number; readonly capabilities?: readonly string[] };

const CAPABLE = [E2EE_LIVE_LOCATION_CAPABILITY];

const sessionOf = (userId: string, deviceId: number, registrationId: number): string => {
  if (userId === ALICE && deviceId === 1) return ALICE_SESSION;
  if (userId === MALLORY) return MALLORY_SESSION;
  return `${deviceId}${registrationId}`.padEnd(24, '0');
};

function seeded(options: { readonly devices?: readonly Device[]; readonly blocked?: boolean } = {}) {
  const store = createFakeE2EEStore();
  const devices: readonly Device[] = options.devices ?? [
    { userId: ALICE, deviceId: 1, registrationId: 101, capabilities: CAPABLE },
    { userId: ALICE, deviceId: 2, registrationId: 102, capabilities: CAPABLE },
    { userId: BOB, deviceId: 1, registrationId: 201, capabilities: CAPABLE },
  ];
  devices.forEach(({ userId, deviceId, registrationId, capabilities }) =>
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
  const delivered: EnvelopeDelivery[] = [];
  const woken: string[][] = [];
  const relay = createE2EESignalRelay({
    prisma: store.prisma as never,
    deliver: (deliveries) => delivered.push(...deliveries),
    wake: async (userIds) => {
      woken.push([...userIds]);
    },
    blockedBetween: async () => options.blocked ?? false,
    now: () => NOW,
  });
  return { store, relay, delivered, woken };
}

const envelope = (userId: string, deviceId: number, registrationId: number, body = 'cG9pbnQ=') => ({
  userId,
  deviceId,
  registrationId,
  type: 2 as const,
  body,
});

const transient = (overrides: Partial<E2EESignalRelayRequest> = {}): E2EESignalRelayRequest => ({
  protocol: LIBSIGNAL_PROTOCOL,
  senderDeviceId: 1,
  unapprovedOwnDevices: [],
  envelopes: [envelope(ALICE, 2, 102), envelope(BOB, 1, 201)],
  wake: false,
  delivery: 'transient',
  ...overrides,
});

const send = (relay: ReturnType<typeof seeded>['relay'], request: E2EESignalRelayRequest, conversationId = CONVERSATION) =>
  relay.relay({ conversationId, senderUserId: ALICE, sessionId: ALICE_SESSION, request });

const refusalOf = async (promise: Promise<unknown>): Promise<E2eeRelayRefusedError> => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof E2eeRelayRefusedError) return error;
    throw error;
  }
  throw new Error('refus attendu');
};

describe('un signal transitoire', () => {
  it('part en temps réel à chaque appareil adressé, sans qu’aucune enveloppe soit rangée', async () => {
    const { store, relay, delivered } = seeded();

    const relayed = await send(relay, transient());

    expect(store.collections.MessageEnvelope.rows).toHaveLength(0);
    expect(relayed).toEqual({ signalId: expect.stringMatching(/^[a-f0-9]{24}$/), envelopes: 2, delivery: 'transient' });
    expect(delivered.map(({ recipient, envelope: served }) => [recipient.userId, recipient.deviceId, recipient.registrationId, served.body])).toEqual([
      [ALICE, 2, 102, 'cG9pbnQ='],
      [BOB, 1, 201, 'cG9pbnQ='],
    ]);
  });

  it('chaque enveloppe servie a la forme d’une enveloppe rangée : identifiant neuf, signal, expéditeur, horloge du serveur', async () => {
    const { relay, delivered } = seeded();

    const relayed = await send(relay, transient());

    const [first, second] = delivered.map((delivery) => delivery.envelope);
    expect(first).toEqual({
      id: expect.stringMatching(/^[a-f0-9]{24}$/),
      messageId: relayed.signalId,
      conversationId: CONVERSATION,
      recipientRegistrationId: 102,
      senderUserId: ALICE,
      senderDeviceId: 1,
      type: 2,
      body: 'cG9pbnQ=',
      createdAt: NOW.toISOString(),
    });
    expect(first.id).not.toBe(second.id);
    expect(first.id).not.toBe(relayed.signalId);
  });

  it('un message PreKey (type 3) passe aussi : libsignal en émet jusqu’à la réponse du pair', async () => {
    const { relay, delivered } = seeded();

    await send(relay, transient({ envelopes: [{ ...envelope(ALICE, 2, 102), type: 3 }, envelope(BOB, 1, 201)] }));

    expect(delivered.map((delivery) => delivery.envelope.type)).toEqual([3, 2]);
  });

  it('n’atteint QUE les appareils qui déclarent la capacité, mais rend le compte des enveloppes adressées', async () => {
    const { relay, delivered } = seeded({
      devices: [
        { userId: ALICE, deviceId: 1, registrationId: 101, capabilities: CAPABLE },
        { userId: ALICE, deviceId: 2, registrationId: 102, capabilities: ['device-trust-v1'] },
        { userId: BOB, deviceId: 1, registrationId: 201 },
        { userId: BOB, deviceId: 2, registrationId: 202, capabilities: ['device-trust-v1', ...CAPABLE] },
      ],
    });

    const relayed = await send(relay, transient({ envelopes: [envelope(ALICE, 2, 102), envelope(BOB, 1, 201), envelope(BOB, 2, 202)] }));

    expect(relayed.envelopes).toBe(3);
    expect(delivered.map(({ recipient }) => [recipient.userId, recipient.deviceId])).toEqual([[BOB, 2]]);
  });

  it('un signal rangé ignore la capacité : chaque appareil adressé reçoit son enveloppe', async () => {
    const { store, relay, delivered } = seeded({
      devices: [
        { userId: ALICE, deviceId: 1, registrationId: 101 },
        { userId: BOB, deviceId: 1, registrationId: 201 },
      ],
    });

    const relayed = await send(relay, transient({ delivery: 'stored', envelopes: [envelope(BOB, 1, 201)] }));

    expect(relayed.delivery).toBe('stored');
    expect(store.collections.MessageEnvelope.rows).toHaveLength(1);
    expect(delivered).toHaveLength(1);
  });

  it('refuse 400 un réveil, sans rien remettre ni réveiller', async () => {
    const { relay, delivered, woken } = seeded();

    const error = await refusalOf(send(relay, transient({ wake: true })));

    expect([error.status, error.code]).toEqual([400, E2EE_ERROR_CODES.ENVELOPES_INVALID]);
    expect(delivered).toHaveLength(0);
    expect(woken).toHaveLength(0);
  });

  it('refuse 400 un corps au-delà de la borne', async () => {
    const { relay, delivered } = seeded();
    const long = 'A'.repeat(E2EE_TRANSIENT_SIGNAL_BODY_MAX + 4);

    const error = await refusalOf(send(relay, transient({ envelopes: [envelope(ALICE, 2, 102), envelope(BOB, 1, 201, long)] })));

    expect([error.status, error.code]).toEqual([400, E2EE_ERROR_CODES.ENVELOPES_INVALID]);
    expect(delivered).toHaveLength(0);
  });

  it('garde les admissions du relais : le régime (409), Sesame (409), le blocage en tête-à-tête (403)', async () => {
    const clear = seeded();
    const regime = await refusalOf(send(clear.relay, transient(), CLEAR_CONVERSATION));
    const sesame = await refusalOf(send(clear.relay, transient({ envelopes: [envelope(BOB, 1, 201)] })));
    const blocked = seeded({ blocked: true });
    const block = await refusalOf(send(blocked.relay, transient()));

    expect([regime.status, regime.code]).toEqual([409, E2EE_ERROR_CODES.REGIME_CHANGED]);
    expect([sesame.status, sesame.code]).toEqual([409, E2EE_ERROR_CODES.DEVICES_MISMATCH]);
    expect(sesame.mismatch?.missing).toEqual([{ userId: ALICE, deviceId: 2 }]);
    expect([block.status, block.code]).toEqual([403, E2EE_ERROR_CODES.SIGNAL_FORBIDDEN]);
    expect([...clear.delivered, ...blocked.delivered]).toHaveLength(0);
  });

  it('refuse 403 un non-membre, même quand il adresse exactement les appareils des membres', async () => {
    const { relay, delivered } = seeded({
      devices: [
        { userId: ALICE, deviceId: 1, registrationId: 101, capabilities: CAPABLE },
        { userId: ALICE, deviceId: 2, registrationId: 102, capabilities: CAPABLE },
        { userId: BOB, deviceId: 1, registrationId: 201, capabilities: CAPABLE },
        { userId: MALLORY, deviceId: 1, registrationId: 301, capabilities: CAPABLE },
      ],
    });

    const error = await refusalOf(
      relay.relay({
        conversationId: CONVERSATION,
        senderUserId: MALLORY,
        sessionId: MALLORY_SESSION,
        request: transient({ envelopes: [envelope(ALICE, 1, 101), envelope(ALICE, 2, 102), envelope(BOB, 1, 201)] }),
      }),
    );

    expect([error.status, error.code]).toEqual([403, E2EE_ERROR_CODES.SIGNAL_FORBIDDEN]);
    expect(delivered).toHaveLength(0);
  });

  it('refuse 403 un point vers une conversation fermée', async () => {
    const { store, relay, delivered } = seeded();
    const conversation = store.collections.Conversation.rows.find((row) => row.id === CONVERSATION);
    if (conversation) conversation.closedAt = new Date();

    const error = await refusalOf(send(relay, transient()));

    expect([error.status, error.code]).toEqual([403, E2EE_ERROR_CODES.SIGNAL_FORBIDDEN]);
    expect(delivered).toHaveLength(0);
  });

  it('refuse 403 un appareil émetteur que la session ne lie pas', async () => {
    const { relay, delivered } = seeded();

    const error = await refusalOf(relay.relay({ conversationId: CONVERSATION, senderUserId: ALICE, sessionId: 'ab'.repeat(12), request: transient() }));

    expect([error.status, error.code]).toEqual([403, E2EE_ERROR_CODES.DEVICE_NOT_BOUND]);
    expect(delivered).toHaveLength(0);
  });

  it('un point admis ne réveille personne', async () => {
    const { relay, delivered, woken } = seeded();

    await send(relay, transient());

    expect(delivered).toHaveLength(2);
    expect(woken).toEqual([]);
  });
});

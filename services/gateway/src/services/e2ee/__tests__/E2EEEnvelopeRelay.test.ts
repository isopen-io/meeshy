import { E2EE_ERROR_CODES, LIBSIGNAL_PROTOCOL, type E2EERelayRequest } from '@meeshy/shared/types/e2ee-directory';
import { createE2EEEnvelopeRelay, type E2EEEnvelopeRelay } from '../E2EEEnvelopeRelay';
import { E2eeRelayRefusedError } from '../e2ee-relay-errors';
import { createFakeE2EEStore, type FakeE2EEStore } from './fake-e2ee-store';

const ALICE = 'a1'.repeat(12);
const BOB = 'b2'.repeat(12);
const MALLORY = 'e5'.repeat(12);
/**
 * #20091 — un membre BANNI dont la ligne est restée `isActive: true`. L'état
 * existe en base (le producteur est fermé depuis #19688, aucune migration n'a
 * repris les lignes existantes), et son appareil n'est pas retiré : seule la
 * clause de PARTICIPATION VIVANTE l'écarte de l'annuaire.
 */
const BANNI = 'f7'.repeat(12);
const CONVERSATION = 'f6'.repeat(12);
/** La paire `e2ee` du piège de #20091 : Alice et un banni dont la ligne est restée active. */
const PAIRE_BANNIE = 'f8'.repeat(12);
const ALICE_SESSION = 'c3'.repeat(12);
const BOB_SESSION = 'd4'.repeat(12);
const MESSAGE = '0a'.repeat(12);

const NOW = new Date('2026-10-23T12:00:00Z');

function seeded(): { store: FakeE2EEStore; relay: E2EEEnvelopeRelay } {
  const store = createFakeE2EEStore();
  const device = (userId: string, deviceId: number, registrationId: number, sessionId: string, retiredAt: Date | null = null) =>
    store.collections.E2EEDevice.insert({ userId, deviceId, registrationId, sessionId, retiredAt, identityKey: 'ik', platform: 'ios' });
  device(ALICE, 1, 101, ALICE_SESSION);
  device(ALICE, 2, 102, 'aa'.repeat(12));
  device(BOB, 1, 201, BOB_SESSION);
  device(BOB, 2, 202, 'bb'.repeat(12), new Date());
  device(MALLORY, 1, 301, 'ee'.repeat(12));
  device(BANNI, 1, 401, 'ff'.repeat(12));
  store.collections.Participant.insert({ conversationId: CONVERSATION, userId: ALICE });
  store.collections.Participant.insert({ conversationId: CONVERSATION, userId: BOB });
  store.collections.Participant.insert({ conversationId: CONVERSATION, userId: null, type: 'anonymous' });
  store.collections.Participant.insert({ conversationId: CONVERSATION, userId: MALLORY, isActive: false });
  // #20091 — la PAIRE du piège, à part : dans la conversation nominale, un
  // membre de plus changerait l'annuaire de TOUS les témoins d'à côté.
  store.collections.Participant.insert({ conversationId: PAIRE_BANNIE, userId: ALICE });
  store.collections.Participant.insert({ conversationId: PAIRE_BANNIE, userId: BANNI, isActive: true, bannedAt: NOW });
  return { store, relay: createE2EEEnvelopeRelay({ prisma: store.prisma as never, now: () => NOW }) };
}

const envelope = (userId: string, deviceId: number, registrationId: number, body = 'Y2lwaGVy') => ({ userId, deviceId, registrationId, type: 3 as const, body });

const relayRequest = (overrides: Partial<E2EERelayRequest> = {}): E2EERelayRequest => ({
  protocol: LIBSIGNAL_PROTOCOL,
  senderDeviceId: 1,
  sessionId: ALICE_SESSION,
  unapprovedOwnDevices: [],
  envelopes: [envelope(ALICE, 2, 102), envelope(BOB, 1, 201)],
  ...overrides,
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

describe("le relais d'enveloppes libsignal", () => {
  describe("admission d'un envoi", () => {

    /**
     * #20091 — L'ANNUAIRE RESTE LARGE, et ce témoin le GÈLE.
     *
     * L'annuaire est bien une AUDIENCE au sens de #16690, et un premier jet du
     * lot l'avait resserré sur la loi de participation vivante. L'audit
     * adversarial a mesuré que la prémisse était FAUSSE : les trois lectures
     * qui servent la liste de membres au client — et `mayReadKeysOf`, qui
     * autorise la lecture des clés — sont toutes en `isActive` NU. Resserrer
     * ici FAIT DIVERGER l'annuaire de ce que l'émetteur adresse, et
     * `compareDeviceSets` exige l'égalité EXACTE : le résultat n'est pas une
     * audience plus étroite, c'est un `409 DEVICES_MISMATCH` sur CHAQUE envoi.
     *
     * Le chiffrement de bout en bout étant réservé aux PAIRES, le
     * banni-mais-actif y est le SEUL pair : la panne frappe donc le membre
     * légitime, définitivement, dans une conversation que rien ne ramène en
     * clair (#12949).
     *
     * **Ce témoin est un PIÈGE ARMÉ, délibérément** (règle du cycle 84) : il
     * tombe le jour où quelqu'un resserre cette clause, et l'oblige à voir ce
     * qu'il casse — ou à faire converger les quatre lectures dans le même lot,
     * ce qui est #20093. Il n'atteste pas que la clause large est BONNE ; il
     * atteste qu'on a mesuré ce que la resserrer coûte.
     */
    it("garde dans l'annuaire un membre banni dont la ligne est restée active — #20093 avant de resserrer", async () => {
      const { relay } = seeded();

      // Sans adresser le banni : REFUSÉ, parce que l'annuaire le porte.
      const manquant = await refusalOf(
        relay.admit({
          conversationId: PAIRE_BANNIE,
          senderUserId: ALICE,
          relay: relayRequest({ envelopes: [envelope(ALICE, 2, 102)] }),
        }),
      );
      expect(manquant.code).toBe(E2EE_ERROR_CODES.DEVICES_MISMATCH);

      // En l'adressant : ADMIS. C'est l'état MESURÉ, pas l'état souhaité.
      await expect(
        relay.admit({
          conversationId: PAIRE_BANNIE,
          senderUserId: ALICE,
          relay: relayRequest({ envelopes: [envelope(ALICE, 2, 102), envelope(BANNI, 1, 401)] }),
        }),
      ).resolves.toMatchObject({ senderUserId: ALICE });
    });

    it('refuse en 409 E2EE_DEVICES_MISMATCH une liste incomplète, en trop ou périmée — et le dit', async () => {
      const { relay } = seeded();
      const error = await refusalOf(
        relay.admit({
          conversationId: CONVERSATION,
          senderUserId: ALICE,
          relay: relayRequest({ envelopes: [envelope(BOB, 1, 999), envelope(BOB, 2, 202), envelope(MALLORY, 1, 301)] }),
        }),
      );
      expect(error.code).toBe(E2EE_ERROR_CODES.DEVICES_MISMATCH);
      expect(error.status).toBe(409);
      expect(error.mismatch).toEqual({
        missing: [{ userId: ALICE, deviceId: 2 }],
        extra: [{ userId: BOB, deviceId: 2 }, { userId: MALLORY, deviceId: 1 }],
        stale: [{ userId: BOB, deviceId: 1 }],
      });
    });

    it("refuse un appareil émetteur qui n'est pas celui de la session appelante", async () => {
      const { relay } = seeded();
      const error = await refusalOf(relay.admit({ conversationId: CONVERSATION, senderUserId: ALICE, relay: relayRequest({ senderDeviceId: 2 }) }));
      expect(error.code).toBe(E2EE_ERROR_CODES.DEVICE_NOT_BOUND);
      expect(error.status).toBe(403);
    });

    it('refuse un envoi sans session identifiée', async () => {
      const { relay } = seeded();
      const error = await refusalOf(relay.admit({ conversationId: CONVERSATION, senderUserId: ALICE, relay: relayRequest({ sessionId: null }) }));
      expect(error.code).toBe(E2EE_ERROR_CODES.DEVICE_NOT_BOUND);
    });

    it("n'exclut que MES appareils non approuvés, jamais celui d'un contact", async () => {
      const { relay } = seeded();
      await expect(
        relay.admit({ conversationId: CONVERSATION, senderUserId: ALICE, relay: relayRequest({ unapprovedOwnDevices: [2], envelopes: [envelope(BOB, 1, 201)] }) }),
      ).resolves.toBeDefined();

      const error = await refusalOf(
        relay.admit({ conversationId: CONVERSATION, senderUserId: ALICE, relay: relayRequest({ unapprovedOwnDevices: [7], envelopes: [envelope(BOB, 1, 201)] }) }),
      );
      expect(error.code).toBe(E2EE_ERROR_CODES.ENVELOPES_INVALID);
    });
  });

  describe('persistance, lecture et accusé', () => {
    async function persisted() {
      const context = seeded();
      const admitted = await context.relay.admit({ conversationId: CONVERSATION, senderUserId: ALICE, relay: relayRequest() });
      const served = await context.relay.persist({ messageId: MESSAGE, conversationId: CONVERSATION, admitted });
      return { ...context, served };
    }

    it('range une enveloppe par appareil destinataire et rend ce qu’il faut distribuer', async () => {
      const { store, served } = await persisted();
      expect(store.collections.MessageEnvelope.rows).toHaveLength(2);
      expect(served.map((item) => [item.recipient.userId, item.recipient.deviceId])).toEqual([[ALICE, 2], [BOB, 1]]);
      expect(served[0].envelope).toMatchObject({ messageId: MESSAGE, senderUserId: ALICE, senderDeviceId: 1, type: 3 });
    });

    it("ne sert à un appareil QUE ses enveloppes, et seulement à sa session", async () => {
      const { relay } = await persisted();
      const bob = await relay.listFor({ userId: BOB, sessionId: BOB_SESSION });
      expect(bob).toHaveLength(1);
      expect(bob[0].conversationId).toBe(CONVERSATION);

      const error = await refusalOf(relay.listFor({ userId: BOB, sessionId: ALICE_SESSION }));
      expect(error.code).toBe(E2EE_ERROR_CODES.DEVICE_NOT_BOUND);
    });

    it("efface à l'accusé de réception les seules enveloppes de l'appareil qui accuse", async () => {
      const { relay, store, served } = await persisted();
      const ids = served.map((item) => item.envelope.id);

      const deleted = await relay.ack({ userId: BOB, sessionId: BOB_SESSION, ids });

      expect(deleted).toBe(1);
      expect(store.collections.MessageEnvelope.rows.map((row) => row.recipientUserId)).toEqual([ALICE]);
    });

    describe('ce que plus personne ne reçoit', () => {
      const PAST = new Date(NOW.getTime() - 60_000);
      const idAt = (n: number) => n.toString(16).padStart(24, '0');

      /** Une enveloppe par message, dans l'ordre, pour l'appareil de Bob ; `null` : aucune ligne `Message` (un signal). */
      const pendingFor = (states: readonly (Record<string, unknown> | null)[]) => {
        const context = seeded();
        states.forEach((state, index) => {
          const messageId = idAt(0x100 + index);
          if (state !== null) context.store.collections.Message.insert({ id: messageId, ...state });
          context.store.collections.MessageEnvelope.insert({
            id: idAt(0x200 + index), messageId, conversationId: CONVERSATION, recipientUserId: BOB, recipientDeviceId: 1,
            recipientRegistrationId: 201, senderUserId: ALICE, senderDeviceId: 1, type: 3, body: `corps-${index}`,
          });
        });
        const read = async (page: { after?: string; limit?: number } = {}) =>
          (await context.relay.listFor({ userId: BOB, sessionId: BOB_SESSION, ...page })).map((row) => row.body);
        return { ...context, read };
      };

      it.each<[string, Record<string, unknown>]>([
        ['supprimé', { deletedAt: PAST }],
        ['au bout de sa durée de vie', { lifetimeEndsAt: NOW }],
        ['éphémère et échu', { expiresAt: PAST }],
        ['à vue unique et consommé', { viewOnceBurnedAt: PAST }],
      ])('un message %s : son chiffré n’est plus servi', async (_name, state) => {
        await expect(pendingFor([state]).read()).resolves.toEqual([]);
      });

      it('un message vivant, et un signal, qui n’a pas de ligne de message : servis', async () => {
        const { read } = pendingFor([{ lifetimeEndsAt: new Date(NOW.getTime() + 1) }, null]);
        await expect(read()).resolves.toEqual(['corps-0', 'corps-1']);
      });

      it('une page entière écartée ne coupe pas le rattrapage : la suivante est servie, et rien n’est sauté', async () => {
        const gone = { deletedAt: PAST };
        const { read, relay } = pendingFor([gone, gone, gone, {}, gone, {}]);
        const first = await relay.listFor({ userId: BOB, sessionId: BOB_SESSION, limit: 2 });
        expect(first.map((row) => row.body)).toEqual(['corps-3']);
        await expect(read({ after: first[0].id, limit: 2 })).resolves.toEqual(['corps-5']);
        await expect(read({ after: idAt(0x205), limit: 2 })).resolves.toEqual([]);
      });
    });

    it('balaie les enveloppes de plus de 30 jours', async () => {
      const { relay, store } = await persisted();
      store.collections.MessageEnvelope.rows[0].createdAt = new Date('2026-09-01T00:00:00Z');

      await expect(relay.sweep()).resolves.toBe(1);
      expect(store.collections.MessageEnvelope.rows).toHaveLength(1);
    });
  });
});

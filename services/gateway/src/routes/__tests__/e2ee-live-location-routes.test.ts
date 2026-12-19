/**
 * Les routes du canal des points de position chiffrés (#24660) : le secours REST
 * de la socket et le sondage des capacités du relais, prouvés par le transport
 * HTTP réel (Fastify) contre le magasin en mémoire.
 *
 * @jest-environment node
 */
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import rateLimit from '@fastify/rate-limit';
import { E2EE_ERROR_CODES, LIBSIGNAL_PROTOCOL } from '@meeshy/shared/types/e2ee-directory';
import { E2EE_LIVE_LOCATION_CAPABILITY } from '@meeshy/shared/types/e2ee-live-location-relay';
import { liveLocationPointRateLimit, registerE2EELiveLocationRoutes } from '../e2ee-live-location';
import { createE2EELiveLocationRelay, type LiveLocationPointDelivery } from '../../services/e2ee/E2EELiveLocationRelay';
import { createFakeE2EEStore } from '../../services/e2ee/__tests__/fake-e2ee-store';
import { SEALED_POINT } from '../../services/e2ee/__tests__/sealed-point-fixture';

const ALICE = 'a1'.repeat(12);
const BOB = 'b2'.repeat(12);
const CONVERSATION = 'f6'.repeat(12);
const SESSIONS: Record<string, string> = { alice: 'c3'.repeat(12), bob: 'd4'.repeat(12) };
const USERS: Record<string, string> = { alice: ALICE, bob: BOB };

async function buildApp(options: { readonly rateLimited?: boolean } = {}) {
  const store = createFakeE2EEStore();
  const capabilities = [E2EE_LIVE_LOCATION_CAPABILITY];
  store.collections.E2EEDevice.insert({ userId: ALICE, deviceId: 1, registrationId: 101, sessionId: SESSIONS.alice, identityKey: 'ik', platform: 'ios', capabilities });
  store.collections.E2EEDevice.insert({ userId: BOB, deviceId: 1, registrationId: 201, sessionId: SESSIONS.bob, identityKey: 'ik', platform: 'ios', capabilities });
  store.collections.Conversation.insert({ id: CONVERSATION, encryptionMode: 'e2ee' });
  store.collections.Participant.insert({ conversationId: CONVERSATION, userId: ALICE });
  store.collections.Participant.insert({ conversationId: CONVERSATION, userId: BOB });
  const app: FastifyInstance = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  if (options.rateLimited) await app.register(rateLimit, { global: false });
  const auth = async (request: FastifyRequest) => {
    const who = String(request.headers['x-test-user'] ?? '');
    (request as unknown as { authContext: unknown }).authContext = who === 'alice-without-session'
      ? { isAuthenticated: true, isAnonymous: false, userId: ALICE }
      : USERS[who]
        ? { isAuthenticated: true, isAnonymous: false, userId: USERS[who], sessionId: SESSIONS[who] }
        : { isAuthenticated: false, isAnonymous: true };
  };
  const delivered: LiveLocationPointDelivery[] = [];
  registerE2EELiveLocationRoutes(app, {
    auth,
    points: createE2EELiveLocationRelay({ prisma: store.prisma as never, deliver: (d) => delivered.push(...d), blockedBetween: async () => false }),
  });
  await app.ready();
  return { app, store, delivered };
}

const point = (overrides: Record<string, unknown> = {}) => ({
  protocol: LIBSIGNAL_PROTOCOL,
  senderDeviceId: 1,
  body: SEALED_POINT,
  recipients: [{ userId: BOB, deviceId: 1, registrationId: 201 }],
  ...overrides,
});

const post = (app: FastifyInstance, who: string, payload: unknown) =>
  app.inject({ method: 'POST', url: `/e2ee/conversations/${CONVERSATION}/live-location/points`, headers: { 'x-test-user': who }, payload: payload as object });

describe('POST /e2ee/conversations/:conversationId/live-location/points', () => {
  it('remet le point sans le ranger et rend le compte adressé', async () => {
    const { app, store, delivered } = await buildApp();

    const res = await post(app, 'alice', point());

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ success: true, data: { recipients: 1 } });
    expect(delivered.map((delivery) => delivery.recipient.userId)).toEqual([BOB]);
    expect(store.collections.MessageEnvelope.rows).toHaveLength(0);
  });

  it('refuse une charge invalide (400), un appelant sans compte (401) et une clé privée glissée (400)', async () => {
    const { app, delivered } = await buildApp();

    const invalid = await post(app, 'alice', point({ body: 'A'.repeat(2000) }));
    const anonymous = await post(app, 'nobody', point());
    const privateKey = await post(app, 'alice', point({ privateKey: 'AAAA' }));

    expect([invalid.statusCode, anonymous.statusCode, privateKey.statusCode]).toEqual([400, 401, 400]);
    expect(invalid.json()).toMatchObject({ code: E2EE_ERROR_CODES.ENVELOPES_INVALID });
    expect(delivered).toHaveLength(0);
  });

  it("refuse 401 un compte authentifié sans session d'appareil, et une position en clair encodée en base64 (400)", async () => {
    const { app, delivered } = await buildApp();

    const withoutSession = await post(app, 'alice-without-session', point());
    const cleartext = await post(app, 'alice', point({ body: Buffer.from('{"lat":48.85,"lng":2.35}').toString('base64') }));

    expect([withoutSession.statusCode, cleartext.statusCode]).toEqual([401, 400]);
    expect(delivered).toHaveLength(0);
  });

  it('la route compte ses points par COMPTE, au plafond du seau des points', async () => {
    const { app } = await buildApp({ rateLimited: true });

    const alice = await Promise.all(Array.from({ length: liveLocationPointRateLimit.max + 1 }, () => post(app, 'alice', point())));
    const bob = await post(app, 'bob', point({ senderDeviceId: 1, recipients: [{ userId: ALICE, deviceId: 1, registrationId: 101 }] }));

    expect(alice.filter((res) => res.statusCode === 200)).toHaveLength(liveLocationPointRateLimit.max);
    expect(alice.filter((res) => res.statusCode === 429)).toHaveLength(1);
    expect(bob.statusCode).toBe(200);
  });

  it('rend le refus Sesame (409) avec son écart', async () => {
    const { app } = await buildApp();

    const res = await post(app, 'alice', point({ recipients: [{ userId: BOB, deviceId: 1, registrationId: 999 }] }));

    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: E2EE_ERROR_CODES.DEVICES_MISMATCH, stale: [{ userId: BOB, deviceId: 1 }] });
  });

  it('compte les points dans un seau à lui, plus étroit que celui des signaux', () => {
    const request = { authContext: { userId: ALICE }, ip: '10.0.0.1' } as unknown as FastifyRequest;

    expect(liveLocationPointRateLimit.max).toBe(120);
    expect(liveLocationPointRateLimit.keyGenerator(request)).toBe(`e2ee:live-location-points:${ALICE}`);
  });
});

describe('GET /e2ee/relay-features', () => {
  it('dit au client que ce relais porte les points de position chiffrés', async () => {
    const { app } = await buildApp();

    const res = await app.inject({ method: 'GET', url: '/e2ee/relay-features', headers: { 'x-test-user': 'alice' } });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ success: true, data: { liveLocationPoints: 1 } });
  });
});

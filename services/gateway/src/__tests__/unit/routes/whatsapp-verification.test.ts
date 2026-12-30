/**
 * Vérifier son numéro en envoyant un message WhatsApp (#24088) — les quatre
 * adresses, traversées par la vraie sérialisation (`inject`).
 *
 * @jest-environment node
 */

import crypto from 'crypto';
import { describe, it, expect } from '@jest/globals';
import Fastify from 'fastify';

import { whatsappVerificationRoutes } from '../../../routes/whatsapp-verification';
import type {
  ChallengeStore,
  WhatsAppVerificationConfig,
  WhatsAppVerificationStore,
} from '../../../services/auth/whatsapp-verification';

const config: WhatsAppVerificationConfig = {
  businessNumber: '33100000000',
  appSecret: 'app-secret-with-enough-entropy',
  verifyToken: 'verify-token-with-enough-entropy',
};

const USER_ID = '64b000000000000000000001';

const memoryStore = (): ChallengeStore => {
  const entries = new Map<string, string>();
  return {
    getStrict: async (key) => entries.get(key) ?? null,
    setStrict: async (key, value) => {
      entries.set(key, value);
    },
    setnxStrict: async (key, value) => {
      if (entries.has(key)) return false;
      entries.set(key, value);
      return true;
    },
    advanceStrict: async (key, from, to) => {
      if (entries.get(key) !== from) return false;
      entries.set(key, to);
      return true;
    },
    delIfStrict: async (key, value) => entries.get(key) === value && entries.delete(key),
  };
};

const world = () => {
  const user = { id: USER_ID, phoneNumber: '+33612345678', phoneVerifiedAt: null as Date | null, isActive: true };
  const prisma = {
    user: {
      findUnique: async ({ where }: { where: { id: string } }) => (where.id === user.id ? user : null),
      findFirst: async () => null,
      updateMany: async ({ where, data }: { where: { id: string; phoneVerifiedAt: null }; data: { phoneVerifiedAt: Date } }) => {
        if (where.id !== user.id || user.phoneVerifiedAt !== null) return { count: 0 };
        user.phoneVerifiedAt = data.phoneVerifiedAt;
        return { count: 1 };
      },
    },
  } as unknown as WhatsAppVerificationStore;
  return { user, prisma };
};

const buildApp = async (
  overrides: { config?: WhatsAppVerificationConfig | null; store?: ChallengeStore; signedInAs?: string | null } = {},
) => {
  const state = world();
  const verified: string[] = [];
  const app = Fastify();
  const signedInAs = overrides.signedInAs === undefined ? USER_ID : overrides.signedInAs;
  app.decorate('authenticate', async (request: { user?: unknown }, reply: { status: (n: number) => { send: (b: unknown) => void } }) => {
    if (signedInAs === null) return reply.status(401).send({ success: false, error: 'Unauthorized', code: 'UNAUTHORIZED' });
    request.user = { userId: signedInAs };
  });
  await app.register(whatsappVerificationRoutes, {
    config: overrides.config === undefined ? config : overrides.config,
    store: overrides.store ?? memoryStore(),
    prisma: state.prisma,
    engagement: { recordActivity: async () => undefined as never },
    onVerified: (userId) => verified.push(userId),
  });
  await app.ready();
  return { app, state, verified };
};

const signed = (body: string, secret = config.appSecret) => ({
  'content-type': 'application/json',
  'x-hub-signature-256': `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`,
});

const inbound = (from: string, text: string) =>
  JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '33100000000', phone_number_id: '1' },
              contacts: [{ wa_id: from, profile: { name: 'Alice' } }],
              messages: [{ from, id: 'wamid.1', timestamp: '1', type: 'text', text: { body: text } }],
            },
          },
        ],
      },
    ],
  });

const startChallenge = async (app: Awaited<ReturnType<typeof buildApp>>['app']) => {
  const res = await app.inject({
    method: 'POST',
    url: '/auth/phone/whatsapp-challenge',
    payload: {},
  });
  const whatsapp = res.json().data.whatsapp as { challengeId: string; link: string; expiresAt: string };
  const code = /MEESHY-([A-Z2-9]{8})/.exec(new URL(whatsapp.link).searchParams.get('text') ?? '')?.[1] ?? '';
  return { res, whatsapp, code };
};

describe('POST /auth/phone/whatsapp-challenge', () => {
  it('sert le lien wa.me, l’identifiant du défi et son échéance', async () => {
    const { app } = await buildApp();
    const { res, whatsapp, code } = await startChallenge(app);

    expect(res.statusCode).toBe(200);
    expect(whatsapp.link.startsWith('https://wa.me/33100000000?text=')).toBe(true);
    expect(code).toHaveLength(8);
    expect(whatsapp.challengeId).toMatch(/^[0-9a-f]{32}$/);
    expect(Number.isNaN(Date.parse(whatsapp.expiresAt))).toBe(false);
    await app.close();
  });

  it('sert `whatsapp: null` quand la plateforme n’est pas configurée : le client garde le SMS', async () => {
    const { app } = await buildApp({ config: null });

    const res = await app.inject({
      method: 'POST',
      url: '/auth/phone/whatsapp-challenge',
      payload: {},
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ success: true, data: { whatsapp: null } });
    await app.close();
  });

  it('exige une session : aucun défi pour un appelant anonyme', async () => {
    const { app } = await buildApp({ signedInAs: null });

    const res = await app.inject({ method: 'POST', url: '/auth/phone/whatsapp-challenge', payload: {} });

    expect(res.statusCode).toBe(401);
    await app.close();
  });

  it('ignore un numéro passé dans le corps : le défi porte le numéro du compte connecté', async () => {
    const { app, state } = await buildApp();

    const res = await app.inject({
      method: 'POST',
      url: '/auth/phone/whatsapp-challenge',
      payload: { phoneNumber: '+33699999999' },
    });
    const { code } = { code: /MEESHY-([A-Z2-9]{8})/.exec(new URL(res.json().data.whatsapp.link).searchParams.get('text') ?? '')?.[1] };
    const intruder = inbound('33699999999', `MEESHY-${code}`);
    await app.inject({ method: 'POST', url: '/webhooks/whatsapp', headers: signed(intruder), payload: intruder });

    expect(state.user.phoneVerifiedAt).toBeNull();
    await app.close();
  });

  it('refuse un numéro déjà vérifié avec un code stable', async () => {
    const { app, state } = await buildApp();
    state.user.phoneVerifiedAt = new Date();

    const res = await app.inject({
      method: 'POST',
      url: '/auth/phone/whatsapp-challenge',
      payload: {},
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('PHONE_ALREADY_VERIFIED');
    await app.close();
  });
});

describe('GET /webhooks/whatsapp — poignée de main de Meta', () => {
  const handshake = (token: string) =>
    `/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(token)}&hub.challenge=1158201444`;

  it('rend le `hub.challenge` en texte brut au bon jeton', async () => {
    const { app } = await buildApp();

    const res = await app.inject({ method: 'GET', url: handshake(config.verifyToken) });

    expect(res.statusCode).toBe(200);
    expect(res.body).toBe('1158201444');
    await app.close();
  });

  it('refuse un mauvais jeton', async () => {
    const { app } = await buildApp();

    const res = await app.inject({ method: 'GET', url: handshake('verify-token-with-enough-entropX') });

    expect(res.statusCode).toBe(403);
    await app.close();
  });

  it('refuse tout quand la plateforme n’est pas configurée', async () => {
    const { app } = await buildApp({ config: null });

    const res = await app.inject({ method: 'GET', url: handshake(config.verifyToken) });

    expect(res.statusCode).toBe(403);
    await app.close();
  });
});

describe('POST /webhooks/whatsapp', () => {
  it('le message du titulaire vérifie le numéro, et le défi passe à « verified »', async () => {
    const { app, state, verified } = await buildApp();
    const { whatsapp, code } = await startChallenge(app);
    const body = inbound('33612345678', `MEESHY-${code} ✅`);

    const res = await app.inject({ method: 'POST', url: '/webhooks/whatsapp', headers: signed(body), payload: body });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ success: true, data: { processed: 1 } });
    expect(state.user.phoneVerifiedAt).toBeInstanceOf(Date);
    expect(verified).toEqual([USER_ID]);

    const status = await app.inject({ method: 'GET', url: `/auth/phone/whatsapp-challenge/${whatsapp.challengeId}` });
    expect(status.json()).toEqual({ success: true, data: { status: 'verified' } });
    expect(status.headers['cache-control']).toBe('no-store');
    await app.close();
  });

  it('refuse une charge non signée ou mal signée, sans rien vérifier', async () => {
    const { app, state } = await buildApp();
    const { code } = await startChallenge(app);
    const body = inbound('33612345678', `MEESHY-${code}`);

    const unsigned = await app.inject({
      method: 'POST',
      url: '/webhooks/whatsapp',
      headers: { 'content-type': 'application/json' },
      payload: body,
    });
    const forged = await app.inject({
      method: 'POST',
      url: '/webhooks/whatsapp',
      headers: signed(body, 'someone-else-secret-value'),
      payload: body,
    });

    expect(unsigned.statusCode).toBe(401);
    expect(forged.statusCode).toBe(401);
    expect(state.user.phoneVerifiedAt).toBeNull();
    await app.close();
  });

  it('un code envoyé depuis un autre numéro est reçu (200) mais ne vérifie rien', async () => {
    const { app, state, verified } = await buildApp();
    const { whatsapp, code } = await startChallenge(app);
    const body = inbound('33699999999', `MEESHY-${code}`);

    const res = await app.inject({ method: 'POST', url: '/webhooks/whatsapp', headers: signed(body), payload: body });

    expect(res.statusCode).toBe(200);
    expect(state.user.phoneVerifiedAt).toBeNull();
    expect(verified).toEqual([]);
    const status = await app.inject({ method: 'GET', url: `/auth/phone/whatsapp-challenge/${whatsapp.challengeId}` });
    expect(status.json().data.status).toBe('pending');
    await app.close();
  });

  it('répond 404 quand la plateforme n’est pas configurée', async () => {
    const { app } = await buildApp({ config: null });
    const body = inbound('33612345678', 'MEESHY-ABCD2345');

    const res = await app.inject({ method: 'POST', url: '/webhooks/whatsapp', headers: signed(body), payload: body });

    expect(res.statusCode).toBe(404);
    await app.close();
  });

  it('répond 500 quand la base refuse l’écriture, pour que Meta relivre', async () => {
    const { app, state } = await buildApp();
    const { code } = await startChallenge(app);
    (state.prisma.user as { updateMany: unknown }).updateMany = async () => {
      throw new Error('mongo down');
    };
    const body = inbound('33612345678', `MEESHY-${code}`);

    const res = await app.inject({ method: 'POST', url: '/webhooks/whatsapp', headers: signed(body), payload: body });

    expect(res.statusCode).toBe(500);
    await app.close();
  });
});

describe('POST /webhooks/whatsapp — magasin partagé muet', () => {
  it('répond 500 pour que Meta relivre, au lieu d’accuser réception d’un message perdu', async () => {
    const down = async (): Promise<never> => {
      throw new Error('redis down');
    };
    const { app, state } = await buildApp({
      store: { getStrict: down, setStrict: down, setnxStrict: down, advanceStrict: down, delIfStrict: down },
    });
    const body = inbound('33612345678', 'MEESHY-ABCD2345');

    const res = await app.inject({ method: 'POST', url: '/webhooks/whatsapp', headers: signed(body), payload: body });

    expect(res.statusCode).toBe(500);
    expect(state.user.phoneVerifiedAt).toBeNull();
    await app.close();
  });
});

describe('GET /auth/phone/whatsapp-challenge/:challengeId', () => {
  it('dit « expired » d’un défi inconnu', async () => {
    const { app } = await buildApp();

    const res = await app.inject({ method: 'GET', url: `/auth/phone/whatsapp-challenge/${'a'.repeat(32)}` });

    expect(res.json()).toEqual({ success: true, data: { status: 'expired' } });
    await app.close();
  });
});

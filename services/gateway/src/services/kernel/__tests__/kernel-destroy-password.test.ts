/**
 * Effacer le Kernel exige le mot de passe du compte (#26091), sur les DEUX
 * routes : depuis l'app (`/kernel/destroy`) et depuis le courriel
 * (`/kernel/destroy/confirm`). Rien ne s'efface et le lien n'est pas consommé
 * sans lui ; les essais sont plafonnés par compte, en commun.
 */
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import * as opaque from '@serenity-kit/opaque';
import kernelMeRoutes from '../../../routes/me/kernel';
import { hashPassword } from '../../../utils/password-hash';
import { hashKernelToken, type KernelSideEffects } from '../KernelVaultService';
import { serenityKernelOpaqueServer } from '../KernelOpaqueServer';
import { KERNEL_DESTROY_MAX_PASSWORD_ATTEMPTS } from '../kernel-destroy-password';
import type { MediaObjectStore } from '../../storage/objects/MediaObjectStore';
import { fakeKernelPrisma } from './kernel-fake-prisma';

jest.setTimeout(120_000);

const OWNER = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const OTHER = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const PASSWORD = 'Une-phrase-longue-42';
const TOKEN = 'jeton-du-courriel';
const DAY = 86_400_000;

let serverSetup: string;
let hash: string;
beforeAll(async () => {
  await opaque.ready;
  serverSetup = opaque.server.createSetup();
  hash = await hashPassword(PASSWORD);
});

type Account = { password: string | null };

async function harness(options: { owner?: Account | null; redis?: unknown } = {}) {
  const prisma = fakeKernelPrisma();
  const accounts = new Map<string, Account | null>([[OWNER, options.owner === undefined ? { password: hash } : options.owner], [OTHER, { password: hash }]]);
  for (const userId of [OWNER, OTHER]) {
    const vault = await prisma.kernelVault.create({ data: { userId, opaqueRecord: 'record', wrappedMasterKey: 'mk' } });
    await prisma.kernelDestroyToken.create({
      data: { tokenHash: hashKernelToken(userId === OWNER ? TOKEN : `${TOKEN}-autre`), vaultId: vault.id, userId, expiresAt: new Date(Date.now() + DAY) },
    });
  }
  const user = { findUnique: async ({ where }: { where: { id: string } }) => accounts.get(where.id) ?? null };
  const events: Array<{ userId: string; eventType: string; status: string }> = [];
  const effects: KernelSideEffects = {
    async sendAlert() {},
    async recordSecurityEvent({ userId, eventType, status }) { events.push({ userId, eventType, status }); },
    emitState() {},
    async removeBlobs() {},
  };
  const app: FastifyInstance = Fastify();
  app.decorate('prisma', { ...prisma, user } as never);
  app.decorate('redis', (options.redis ?? null) as never);
  app.decorate('authenticate', async (request: FastifyRequest) => {
    const id = (request.headers['x-test-user'] as string | undefined) ?? OWNER;
    Object.assign(request, { authContext: { isAuthenticated: true, registeredUser: { id } } });
  });
  await app.register(kernelMeRoutes, { opaque: serenityKernelOpaqueServer(serverSetup), effects, store: {} as unknown as MediaObjectStore });
  await app.ready();
  const post = (url: string, payload: Record<string, unknown>, user = OWNER) =>
    app.inject({ method: 'POST', url, payload, headers: { 'x-test-user': user } });
  return {
    events,
    destroy: (payload: Record<string, unknown>, user?: string) => post('/kernel/destroy', payload, user),
    confirm: (payload: Record<string, unknown>, user?: string) => post('/kernel/destroy/confirm', payload, user),
    vaultState: (userId = OWNER) => prisma.kernelVault.rows.find((v) => v.userId === userId)?.state as string,
    tokenUsed: () => Boolean(prisma.kernelDestroyToken.rows.find((t) => t.userId === OWNER)?.usedAt),
  };
}

type Harness = Awaited<ReturnType<typeof harness>>;
const ROUTES: ReadonlyArray<readonly [string, (h: Harness, password?: string) => ReturnType<Harness['destroy']>]> = [
  ['depuis l’app', (h, password) => h.destroy(password === undefined ? {} : { password })],
  ['depuis le courriel', (h, password) => h.confirm(password === undefined ? { token: TOKEN } : { token: TOKEN, password })],
];

describe.each(ROUTES)('effacer le Kernel %s', (_label, erase) => {
  it('un mauvais mot de passe n’efface rien et ne consomme pas le lien', async () => {
    const h = await harness();
    const refused = await erase(h, 'faux');
    expect([refused.statusCode, refused.json().code]).toEqual([400, 'INVALID_PASSWORD']);
    expect(h.vaultState()).toBe('ACTIVE');
    expect(h.tokenUsed()).toBe(false);
    expect((await erase(h, PASSWORD)).statusCode).toBe(200);
    expect(h.vaultState()).toBe('DESTROYED');
  });

  it('un ancien client sans mot de passe est refusé, sans rien effacer ni user d’essai', async () => {
    const h = await harness();
    for (let i = 0; i <= KERNEL_DESTROY_MAX_PASSWORD_ATTEMPTS; i++) {
      const refused = await erase(h);
      expect([refused.statusCode, refused.json().code]).toEqual([400, 'PASSWORD_REQUIRED']);
    }
    expect(h.vaultState()).toBe('ACTIVE');
    expect((await erase(h, PASSWORD)).statusCode).toBe(200);
  });

  it('un compte sans mot de passe est mené à en créer un', async () => {
    const h = await harness({ owner: { password: null } });
    const refused = await erase(h, 'peu importe');
    expect([refused.statusCode, refused.json().code]).toEqual([409, 'PASSWORD_NOT_SET']);
    expect((await erase(h)).json().code).toBe('PASSWORD_NOT_SET');
    expect(h.vaultState()).toBe('ACTIVE');
  });

  it('un compte introuvable n’efface rien', async () => {
    const h = await harness({ owner: null });
    expect((await erase(h, PASSWORD)).statusCode).toBe(404);
    expect(h.vaultState()).toBe('ACTIVE');
  });

  it('un compteur d’essais illisible ferme l’effacement, même avec le bon mot de passe', async () => {
    const broken = { pipeline: () => ({ incr() { return this; }, pttl() { return this; }, exec: async () => { throw new Error('redis muet'); } }) };
    const h = await harness({ redis: broken });
    const refused = await erase(h, PASSWORD);
    expect([refused.statusCode, refused.json().code]).toEqual([503, 'KERNEL_DESTROY_UNAVAILABLE']);
    expect(h.vaultState()).toBe('ACTIVE');
    expect(h.tokenUsed()).toBe(false);
  });
});

describe('le plafond d’essais du mot de passe', () => {
  it('se partage entre les deux routes, dit quand réessayer, et ferme même le bon mot de passe', async () => {
    const h = await harness();
    for (let i = 0; i < KERNEL_DESTROY_MAX_PASSWORD_ATTEMPTS; i++) {
      const refused = i % 2 === 0 ? await h.destroy({ password: `faux${i}` }) : await h.confirm({ token: TOKEN, password: `faux${i}` });
      expect(refused.json().code).toBe('INVALID_PASSWORD');
    }
    for (const closed of [await h.destroy({ password: PASSWORD }), await h.confirm({ token: TOKEN, password: PASSWORD })]) {
      expect([closed.statusCode, closed.json().code]).toEqual([429, 'RATE_LIMIT_EXCEEDED']);
      expect(Number(closed.headers['retry-after'])).toBeGreaterThan(0);
      expect(closed.json().retryAfter).toBeGreaterThan(0);
    }
    expect(h.vaultState()).toBe('ACTIVE');
    expect(h.tokenUsed()).toBe(false);
  });

  it('ne ferme que le compte visé', async () => {
    const h = await harness();
    for (let i = 0; i <= KERNEL_DESTROY_MAX_PASSWORD_ATTEMPTS; i++) await h.destroy({ password: 'faux' });
    expect((await h.destroy({ password: PASSWORD }, OTHER)).statusCode).toBe(200);
    expect(h.vaultState(OTHER)).toBe('DESTROYED');
    expect(h.vaultState()).toBe('ACTIVE');
  });

  it('tient sous des essais simultanés', async () => {
    const h = await harness();
    const answers = await Promise.all(Array.from({ length: 12 }, (_, i) => h.destroy({ password: `faux${i}` })));
    expect(answers.filter((a) => a.json().code === 'INVALID_PASSWORD')).toHaveLength(KERNEL_DESTROY_MAX_PASSWORD_ATTEMPTS);
  });

  it('laisse un événement de sécurité quand les cinq essais sont épuisés, un seul', async () => {
    const h = await harness();
    for (let i = 1; i < KERNEL_DESTROY_MAX_PASSWORD_ATTEMPTS; i++) await h.destroy({ password: 'faux' });
    expect(h.events).toEqual([]);
    for (let i = 0; i < 4; i++) await h.confirm({ token: TOKEN, password: 'faux' });
    expect(h.events).toEqual([{ userId: OWNER, eventType: 'KERNEL_DESTROY_PASSWORD_BLOCKED', status: 'BLOCKED' }]);
  });

  it('un mot de passe juste ne coûte rien, même avec un lien mort', async () => {
    const h = await harness();
    for (let i = 0; i <= KERNEL_DESTROY_MAX_PASSWORD_ATTEMPTS; i++) {
      expect((await h.confirm({ token: 'mort', password: PASSWORD })).json().code).toBe('KERNEL_INVALID_INPUT');
    }
    expect((await h.confirm({ token: TOKEN, password: PASSWORD })).statusCode).toBe(200);
  });
});

describe('l’état du lien ne se dit qu’à qui connaît le mot de passe', () => {
  it.each([['mort', 'mort'], ['vivant', TOKEN], ['absent', undefined], ['d’un autre compte', `${TOKEN}-autre`]])('lien %s et mauvais mot de passe : la même réponse', async (_label, token) => {
    const h = await harness();
    const refused = await h.confirm({ token, password: 'faux' });
    expect([refused.statusCode, refused.json()]).toEqual([400, { success: false, error: 'Invalid password', message: 'Invalid password', code: 'INVALID_PASSWORD' }]);
  });

  it('le lien d’un autre compte n’efface ni l’un ni l’autre', async () => {
    const h = await harness();
    expect((await h.confirm({ token: `${TOKEN}-autre`, password: PASSWORD })).json().code).toBe('KERNEL_INVALID_INPUT');
    expect([h.vaultState(), h.vaultState(OTHER)]).toEqual(['ACTIVE', 'ACTIVE']);
  });
});

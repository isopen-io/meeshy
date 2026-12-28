/**
 * L'ajout au Kernel sans code (#25158) : les routes sont déclarées, fermées, et
 * leurs schémas laissent passer TOUS les champs du contrat partagé.
 */
import Fastify, { type FastifyReply, type FastifyRequest, type FastifySchema } from 'fastify';
import type {
  KernelDepositConvertReply,
  KernelDepositCreateReply,
  KernelDepositDiscardReply,
  KernelDepositKeyReply,
  KernelDepositSettingReply,
  KernelUnconvertedDeposit,
} from '@meeshy/shared/types/kernel-deposit';
import kernelDepositMeRoutes, { KERNEL_DEPOSIT_SCHEMAS } from '../../../../routes/me/kernel-deposits';

const ITEM = 'a'.repeat(24);

async function closedApp() {
  const app = Fastify();
  app.decorate('authenticate', async (request: FastifyRequest, reply: FastifyReply) => {
    if (request.headers['x-user'] === undefined) return reply.code(401).send({ success: false, error: 'Authentication required', code: 'UNAUTHORIZED' });
  });
  await app.register(kernelDepositMeRoutes);
  return app;
}

const ROUTES = [
  ['POST', '/kernel/deposit-keys'],
  ['PUT', '/kernel/deposit-setting'],
  ['POST', '/kernel/deposits'],
  ['PUT', `/kernel/deposits/${ITEM}/parts/0`],
  ['POST', `/kernel/deposits/${ITEM}/commit`],
  ['DELETE', `/kernel/deposits/${ITEM}`],
  ['POST', '/kernel/deposits/convert'],
  ['GET', '/kernel/deposits/unconverted'],
  ['POST', '/kernel/deposits/discard'],
] as const;

describe('les routes de dépôt, sur une passerelle sans serveur OPAQUE', () => {
  it.each(ROUTES)('%s %s : 503, sans cache', async (method, url) => {
    const app = await closedApp();
    const part = url.includes('/parts/');
    const response = await app.inject({
      method, url,
      headers: { 'x-user': 'moi', ...(part ? { 'content-type': 'application/octet-stream' } : {}) },
      ...(part ? { payload: Buffer.alloc(8) } : {}),
    });
    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({ success: false, code: 'KERNEL_UNAVAILABLE' });
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it.each(ROUTES)('%s %s : le compte est exigé', async (method, url) => {
    const app = await closedApp();
    expect((await app.inject({ method, url })).statusCode).toBe(401);
  });
});

describe('ce que les schémas servent', () => {
  const served = async (schema: FastifySchema, status: number, body: object) => {
    const app = Fastify();
    app.get('/', { schema }, async (_request, reply) => reply.code(status).send(body));
    return (await app.inject('/')).json();
  };
  const keys: KernelDepositKeyReply = { folder: 'IMAGE', keyId: 'k', publicKey: 'p', sealedPrivateKey: 's', created: true };
  const setting: KernelDepositSettingReply = { requiresCode: false, settingSeal: null, settingVersion: 0 };
  const created: KernelDepositCreateReply = { id: ITEM, state: 'PENDING', partCount: 1, depositToken: 't', depositExpiresAt: '2026-12-24T12:00:00.000Z' };
  const converted: KernelDepositConvertReply = { converted: [ITEM], already: [ITEM] };
  const row: KernelUnconvertedDeposit = { id: ITEM, folder: 'KEPT', clientItemId: 'c', depositSeal: 's', depositKeyId: 'k', unreadable: true };
  const discarded: KernelDepositDiscardReply = { discarded: [ITEM] };

  it.each([
    ['A', KERNEL_DEPOSIT_SCHEMAS.keys, keys],
    ['B', KERNEL_DEPOSIT_SCHEMAS.setting, setting],
    ['C', KERNEL_DEPOSIT_SCHEMAS.create, created],
    ['D', KERNEL_DEPOSIT_SCHEMAS.part, { part: 0 }],
    ['E', KERNEL_DEPOSIT_SCHEMAS.commit, { id: ITEM, state: 'DEPOSITED' }],
    ['F', KERNEL_DEPOSIT_SCHEMAS.abandon, { deleted: true }],
    ['G', KERNEL_DEPOSIT_SCHEMAS.convert, converted],
    ['H', KERNEL_DEPOSIT_SCHEMAS.unconverted, [row]],
    ['I', KERNEL_DEPOSIT_SCHEMAS.discard, discarded],
  ])('%s : aucun champ du contrat ne se perd', async (_route, schema, data) => {
    expect(await served(schema, 200, { success: true, data })).toEqual({ success: true, data });
  });

  it('le conflit du réglage rend le réglage courant, et un plafond dit quand réessayer', async () => {
    const refusal = { success: false, error: 'x', message: 'x', code: 'X' };
    const conflict = { ...refusal, ...setting, settingSeal: 's' };
    expect(await served(KERNEL_DEPOSIT_SCHEMAS.setting, 409, conflict)).toEqual(conflict);
    const budget = { ...refusal, retryAfter: 60 };
    expect(await served(KERNEL_DEPOSIT_SCHEMAS.create, 429, budget)).toEqual(budget);
  });
});

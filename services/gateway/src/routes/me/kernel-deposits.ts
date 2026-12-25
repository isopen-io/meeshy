/**
 * `/me/kernel/deposit*` — ajouter au Kernel sans code (#25158, § 6.4).
 *
 * Le compte suffit pour DÉPOSER (C à F, avec le jeton de l'élément) ; la session
 * du Kernel est exigée pour tout le reste. Corps : `@meeshy/shared/types/kernel-deposit`.
 * Un détail de refus (`retryAfter`, le réglage courant) s'étale à la RACINE du corps.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { KERNEL_FOLDERS } from '@meeshy/shared/types/kernel-kept';
import {
  KERNEL_DEPOSIT_LIMITS,
  KERNEL_DEPOSIT_TOKEN_HEADER,
  kernelDepositConvertBody,
  kernelDepositCreateBody,
  kernelDepositDiscardBody,
  kernelDepositKeyBody,
  kernelDepositSettingBody,
} from '@meeshy/shared/types/kernel-deposit';
import { KernelDepositService } from '../../services/kernel/KernelDepositService';
import { kernelDepositsEnabled } from '../../services/kernel/kernel-deposit-store';
import { kernelAttemptContextFrom } from '../../services/kernel/kernel-effects';
import { KernelServiceError } from '../../services/kernel/kernel-errors';
import { kernelDepositBudget } from '../../utils/kernel-deposit-budget';
import { validatePagination } from '../../utils/pagination';
import { sendSuccess } from '../../utils/response.js';
import { acceptKernelParts, headerOf, kernelHandler, kernelRuntime, partsArePresent, type KernelRoutesOptions } from './kernel-http';

const text = { type: 'string' } as const;
const flag = { type: 'boolean' } as const;
const whole = { type: 'integer' } as const;
const folder = { type: 'string', enum: KERNEL_FOLDERS } as const;
const state = { type: 'string', enum: ['PENDING', 'COMMITTED', 'DEPOSITED'] } as const;
const ids = { type: 'array', items: text } as const;
const object = <P extends Record<string, unknown>>(properties: P) => ({ type: 'object', properties }) as const;

const setting = { requiresCode: flag, settingSeal: { type: 'string', nullable: true }, settingVersion: whole } as const;
const refusal = (extra: Record<string, unknown> = {}) => ({ ...errorResponseSchema, properties: { ...errorResponseSchema.properties, ...extra } });
const refusals = Object.fromEntries([400, 401, 403, 404, 409, 410, 423, 500, 503].map((status) => [status, errorResponseSchema]));

const route = (summary: string, data: Record<string, unknown>, extra: Record<number, unknown> = {}) => ({
  tags: ['me'],
  summary,
  security: [{ bearerAuth: [] }],
  response: { 200: object({ success: flag, data }), ...refusals, 429: refusal({ retryAfter: whole }), ...extra },
});

export const KERNEL_DEPOSIT_SCHEMAS = {
  keys: route('Provision the deposit key pair of a My Kernel folder', object({ folder, keyId: text, publicKey: text, sealedPrivateKey: text, created: flag })),
  setting: route('Require the My Kernel code on every add', object(setting), { 409: refusal(setting) }),
  create: route('Start adding an item to My Kernel without its code', object({ id: text, state, partCount: whole, depositToken: text, depositExpiresAt: text })),
  part: route('Upload one encrypted part of a deposit', object({ part: whole })),
  commit: route('Commit a deposit', object({ id: text, state })),
  abandon: route('Abandon a deposit in progress', object({ deleted: flag })),
  convert: route('Rewrap opened deposits under their folder key', object({ converted: ids, already: ids })),
  unconverted: route('List the deposits this session can still convert', {
    type: 'array',
    items: object({ id: text, folder, clientItemId: text, depositSeal: text, depositKeyId: text, unreadable: flag }),
  }),
  discard: route('Remove the deposits no device could open', object({ discarded: ids })),
};

/** Le corps d'une route, lu par son schéma partagé ; mal formé, il se refuse avant toute lecture du coffre. */
function read<T>(contract: { safeParse(value: unknown): { success: boolean; data?: T } }, body: unknown): T {
  const { success, data } = contract.safeParse(body);
  if (!success) throw new KernelServiceError('INVALID_INPUT', { reason: 'body' });
  return data!;
}

const tokenOf = (request: FastifyRequest): string | null => headerOf(request, KERNEL_DEPOSIT_TOKEN_HEADER);

export default async function kernelDepositMeRoutes(fastify: FastifyInstance, options: KernelRoutesOptions = {}) {
  const { store, effects, service: vaults } = kernelRuntime(fastify, options);
  const enabled = options.depositsEnabled ?? kernelDepositsEnabled;
  const deposits = vaults && new KernelDepositService({ prisma: fastify.prisma as never, vaults, effects, store, enabled, now: options.now, budget: kernelDepositBudget(fastify) });
  acceptKernelParts(fastify);

  const handle = kernelHandler(deposits);
  /** A, C, D et E, que l'interrupteur ferme avant même de lire la demande. */
  const adding: typeof handle = (run) => handle((call) => {
    call.service.requireEnabled();
    return run(call);
  });
  const partsPresent = partsArePresent(store);
  const onRequest = [fastify.authenticate];
  const schemas = KERNEL_DEPOSIT_SCHEMAS;

  fastify.post('/kernel/deposit-keys', { onRequest, schema: schemas.keys }, adding(async ({ userId, session, service, request, reply }) =>
    sendSuccess(reply, await service.provisionKey(userId, session, read(kernelDepositKeyBody, request.body)))));

  fastify.put('/kernel/deposit-setting', { onRequest, schema: schemas.setting }, handle(async ({ userId, session, service, request, reply }) =>
    sendSuccess(reply, await service.changeSetting(userId, session, read(kernelDepositSettingBody, request.body), await kernelAttemptContextFrom(request)))));

  fastify.post('/kernel/deposits', { onRequest, schema: schemas.create }, adding(async ({ userId, service, request, reply }) =>
    sendSuccess(reply, await service.create(userId, read(kernelDepositCreateBody, request.body)))));

  fastify.put('/kernel/deposits/:id/parts/:n', { onRequest, schema: schemas.part }, adding(async ({ userId, service, request, reply }) => {
    const { id, n } = request.params as { id: string; n: string };
    const part = Number(n);
    await service.writePart(userId, id, tokenOf(request), part, request.body);
    return sendSuccess(reply, { part });
  }));

  fastify.post('/kernel/deposits/:id/commit', { onRequest, schema: schemas.commit }, adding(async ({ userId, service, request, reply }) => {
    const { id } = request.params as { id: string };
    return sendSuccess(reply, await service.commit(userId, id, tokenOf(request), partsPresent));
  }));

  fastify.delete('/kernel/deposits/:id', { onRequest, schema: schemas.abandon }, handle(async ({ userId, service, request, reply }) => {
    const { id } = request.params as { id: string };
    await service.abandon(userId, id, tokenOf(request));
    return sendSuccess(reply, { deleted: true });
  }));

  fastify.post('/kernel/deposits/convert', { onRequest, schema: schemas.convert }, handle(async ({ userId, session, service, request, reply }) =>
    sendSuccess(reply, await service.convert(userId, session, read(kernelDepositConvertBody, request.body)))));

  fastify.get('/kernel/deposits/unconverted', { onRequest, schema: schemas.unconverted }, handle(async ({ userId, session, service, request, reply }) => {
    const { limit: asked, after } = (request.query ?? {}) as Record<string, unknown>;
    const { batch } = KERNEL_DEPOSIT_LIMITS;
    const { limit } = validatePagination(undefined, typeof asked === 'string' ? asked : undefined, { defaultLimit: batch, maxLimit: batch });
    const cursor = typeof after === 'string' && /^[a-f0-9]{24}$/.test(after) ? after : null;
    if (after !== undefined && !cursor) throw new KernelServiceError('INVALID_INPUT', { reason: 'after' });
    return sendSuccess(reply, await service.unconverted(userId, session, { after: cursor, limit }));
  }));

  fastify.post('/kernel/deposits/discard', { onRequest, schema: schemas.discard }, handle(async ({ userId, session, service, request, reply }) =>
    sendSuccess(reply, await service.discard(userId, session, read(kernelDepositDiscardBody, request.body).ids))));
}

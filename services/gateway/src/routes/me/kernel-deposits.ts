/**
 * `/me/kernel/deposit*` — ajouter au Kernel sans code (#25158, § 6.4).
 *
 * FERMÉ : chaque route répond 503, comme une passerelle sans Kernel, et les
 * appareils passent par le code. Les contrats, eux, sont posés : corps dans
 * `@meeshy/shared/types/kernel-deposit`, réponses ci-dessous. Un détail de refus
 * (`retryAfter`, le réglage courant) s'étale à la RACINE du corps, comme partout.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { KERNEL_FOLDERS } from '@meeshy/shared/types/kernel-kept';
import { KERNEL_MAX_PART_BYTES } from '../../services/kernel/KernelVaultService';
import { sendError } from '../../utils/response.js';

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

export default async function kernelDepositMeRoutes(fastify: FastifyInstance) {
  fastify.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: KERNEL_MAX_PART_BYTES }, (_request, body, done) => done(null, body));

  const closed = async (_request: FastifyRequest, reply: FastifyReply) => {
    reply.header('Cache-Control', 'no-store');
    return sendError(reply, 503, 'My Kernel deposits are not available', { code: 'KERNEL_UNAVAILABLE' });
  };
  const onRequest = [fastify.authenticate];
  const { keys, setting: settingSchema, create, part, commit, abandon, convert, unconverted, discard } = KERNEL_DEPOSIT_SCHEMAS;

  fastify.post('/kernel/deposit-keys', { onRequest, schema: keys }, closed);
  fastify.put('/kernel/deposit-setting', { onRequest, schema: settingSchema }, closed);
  fastify.post('/kernel/deposits', { onRequest, schema: create }, closed);
  fastify.put('/kernel/deposits/:id/parts/:n', { onRequest, schema: part }, closed);
  fastify.post('/kernel/deposits/:id/commit', { onRequest, schema: commit }, closed);
  fastify.delete('/kernel/deposits/:id', { onRequest, schema: abandon }, closed);
  fastify.post('/kernel/deposits/convert', { onRequest, schema: convert }, closed);
  fastify.get('/kernel/deposits/unconverted', { onRequest, schema: unconverted }, closed);
  fastify.post('/kernel/deposits/discard', { onRequest, schema: discard }, closed);
}

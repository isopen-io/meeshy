/**
 * Un refus d'appel porte son code et son statut ; une panne rend un 500 sans raconter la base (#26465).
 *
 * @jest-environment node
 */
import Fastify from 'fastify';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { sendCallError } from '../../../routes/call-error-reply';

const answer = async (error: unknown, statusByCode?: Readonly<Record<string, number>>) => {
  const app = Fastify({ logger: false });
  const declared = Object.fromEntries([400, 403, 404, 409, 500].map((status) => [status, errorResponseSchema]));
  app.get('/', { schema: { response: declared } }, async (_request, reply) => sendCallError(reply, error, 'Failed to end call', statusByCode));
  const response = await app.inject({ method: 'GET', url: '/' });
  await app.close();
  return { status: response.statusCode, body: response.json() as Record<string, unknown> };
};

describe('sendCallError', () => {
  it.each([
    ['CALL_NOT_FOUND', 404],
    ['CALL_NOT_ALLOWED', 403],
    ['CALL_STATE_CONFLICT', 409],
    ['NOT_A_PARTICIPANT', 400],
  ])('%s sort en %i, avec son code et son message', async (code, status) => {
    expect(await answer(new Error(`${code}: explication : avec deux-points`))).toEqual({
      status,
      body: { success: false, error: code, code, message: 'explication : avec deux-points' },
    });
  });

  it('une route peut préciser le statut d’un code', async () => {
    expect((await answer(new Error('NOT_A_PARTICIPANT: non'), { NOT_A_PARTICIPANT: 403 })).status).toBe(403);
  });

  it.each([
    ['le client de base', new Error('\nInvalid `prisma.callSession.findUnique()` invocation:\n\nServer selection timeout')],
    ['une valeur sans message', undefined],
  ])('une panne (%s) rend un 500 et le message de repli, jamais son texte', async (_cause, error) => {
    const { status, body } = await answer(error);

    expect(status).toBe(500);
    expect(body).toMatchObject({ success: false, message: 'Failed to end call' });
    expect(JSON.stringify(body)).not.toMatch(/prisma|timeout/i);
  });
});

/**
 * @jest-environment node
 *
 * Une demande d'appel refusée dit pourquoi : le schéma de réponse déclare `error` comme une phrase, et l'objet que
 * la validation y rangeait partait en « [object Object] », sans code ni champ fautif.
 */
import { describe, expect, it, jest } from '@jest/globals';
import Fastify from 'fastify';

jest.mock('../../../middleware/auth', () => ({
  ...(jest.requireActual('../../../middleware/auth') as object),
  createUnifiedAuthMiddleware: () => async () => undefined,
}));

import callRoutes from '../../../routes/calls';

describe('une demande d’appel mal formée', () => {
  it.each(['GET', 'DELETE'] as const)('%s /calls/pas-un-id : une phrase, un code et le champ fautif', async (method) => {
    const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('prisma', {} as never);
    await app.register(callRoutes);

    const res = await app.inject({ method, url: '/calls/pas-un-id' });
    await app.close();

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({
      success: false,
      error: 'Request validation failed',
      code: 'VALIDATION_ERROR',
      message: expect.stringMatching(/^params\.callId: \S/),
      violations: [{ path: 'params.callId', message: expect.any(String) }],
    });
  });
});

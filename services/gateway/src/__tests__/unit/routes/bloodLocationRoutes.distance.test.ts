/**
 * LA DISTANCE D'UN SANG SUIT LES GESTES DE POSITION (#18752) : un point rangé recalcule les paires de son
 * auteur ; effacer l'historique et régler un fantôme (global ou ciblé) les rejouent — chacun APRÈS
 * l'écriture, sans jamais faire échouer le geste.
 *
 * @jest-environment node
 */
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';

const afterMove = jest.fn(async (_params: unknown, _userId: string) => undefined);
const around = jest.fn(async (_params: unknown, _userId: string) => undefined);
const between = jest.fn(async (_params: unknown, _pair: { userA: string; userB: string }) => undefined);
jest.mock('../../../services/bloodDistance/bloodDistanceDeps', () => ({
  refreshBloodDistancesAfterMoveOf: (params: unknown, userId: string) => afterMove(params, userId),
  refreshBloodDistancesAroundOf: (params: unknown, userId: string) => around(params, userId),
  refreshBloodDistanceBetweenOf: (params: unknown, pair: { userA: string; userB: string }) => between(params, pair),
  bloodDistanceDepsOf: () => ({}),
}));

import Fastify, { type FastifyInstance } from 'fastify';
import bloodLocationMeRoutes from '../../../routes/me/blood-location';
import { MOI, PARIS, SANG, bloodWorldAvecConsentements } from '../../helpers/blood-location-world';
import { flushBackground } from '../../helpers/settled';

async function app(world: ReturnType<typeof bloodWorldAvecConsentements>, as: string): Promise<FastifyInstance> {
  const fastify = Fastify();
  fastify.decorateRequest('user', null);
  fastify.decorate('authenticate', async (request: { user: unknown }) => {
    request.user = { userId: as };
  });
  fastify.decorate('prisma', { ...world.prisma, notification: world.notifications.prisma.notification } as never);
  await fastify.register(bloodLocationMeRoutes, { prefix: '/me' });
  await fastify.ready();
  return fastify;
}

let fastify: FastifyInstance | undefined;
const saved = { ...process.env };
beforeEach(() => {
  process.env.BLOOD_LOCATION_ENABLED = 'true';
  process.env.BLOOD_LOCATION_ALLOWLIST = `${MOI},${SANG}`;
  [afterMove, around, between].forEach((fn) => fn.mockClear());
});
afterEach(async () => {
  await fastify?.close();
  fastify = undefined;
  process.env = { ...saved };
});

describe('les gestes de position rejouent la distance', () => {
  it('un point rangé recalcule les paires de son auteur', async () => {
    fastify = await app(bloodWorldAvecConsentements(), MOI);
    const response = await fastify.inject({ method: 'POST', url: '/me/location/blood', payload: PARIS });
    await flushBackground();

    expect(response.json()).toMatchObject({ data: { recorded: true } });
    expect(afterMove.mock.calls.map(([, userId]) => userId)).toEqual([MOI]);
  });

  it('un point refusé (illisible) ne recalcule rien', async () => {
    fastify = await app(bloodWorldAvecConsentements(), MOI);
    await fastify.inject({ method: 'POST', url: '/me/location/blood', payload: { latitude: 'x' } });
    await flushBackground();

    expect(afterMove).not.toHaveBeenCalled();
  });

  it('effacer l\'historique rejoue toutes les paires', async () => {
    fastify = await app(bloodWorldAvecConsentements(), MOI);
    expect((await fastify.inject({ method: 'DELETE', url: '/me/location/history' })).statusCode).toBe(200);

    expect(around.mock.calls.map(([, userId]) => userId)).toEqual([MOI]);
  });

  it('un fantôme ciblé rejoue la paire qu\'il nomme', async () => {
    fastify = await app(bloodWorldAvecConsentements(), MOI);
    expect((await fastify.inject({ method: 'PUT', url: '/me/location/blood-settings', payload: { ghost: true, userId: SANG } })).statusCode).toBe(200);

    expect(between.mock.calls.map(([, pair]) => pair)).toEqual([{ userA: MOI, userB: SANG.toLowerCase() }]);
  });

  it('un rejeu qui lève ne fait pas échouer le geste', async () => {
    afterMove.mockRejectedValueOnce(new Error('redis'));
    fastify = await app(bloodWorldAvecConsentements(), MOI);
    const response = await fastify.inject({ method: 'POST', url: '/me/location/blood', payload: PARIS });
    await flushBackground();

    expect(response.statusCode).toBe(200);
  });
});

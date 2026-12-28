/**
 * La page des mesures de présence lit le service qui TRAVAILLE (#26468).
 *
 * La route construisait son propre `StatusService`, que rien d'autre n'utilisait :
 * elle rendait toujours zéro, et « réinitialiser » ne remettait rien à zéro.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { maintenanceRoutes } from '../../../routes/maintenance';
import { statusServiceFor } from '../../../services/StatusService';

const adminOnly = async (request: FastifyRequest) => {
  Object.assign(request, {
    authContext: { isAuthenticated: true, isAnonymous: false, type: 'user', userId: 'admin_1', registeredUser: { id: 'admin_1', username: 'admin', role: 'ADMIN' } },
  });
};

describe('GET /status-metrics', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;

  beforeEach(async () => {
    prisma = { user: { update: jest.fn(async () => ({})) }, participant: { update: jest.fn(async () => ({})) } } as unknown as PrismaClient;
    app = Fastify({ ajv: { customOptions: { strict: false } } });
    app.decorate('prisma', prisma);
    app.decorate('authenticate', adminOnly);
    await app.register(maintenanceRoutes);
  });
  afterEach(() => app.close());

  const metrics = async () => (await app.inject({ method: 'GET', url: '/status-metrics' })).json().data as { totalRequests: number };

  it('compte l’activité que les routes et le temps réel viennent de noter', async () => {
    await statusServiceFor(prisma).updateAnonymousLastSeen('participant-1');
    statusServiceFor(prisma).noteHeartbeat('user-1');

    expect((await metrics()).totalRequests).toBe(2);
  });

  it('la remise à zéro remet à zéro le service qui travaille', async () => {
    await statusServiceFor(prisma).updateAnonymousLastSeen('participant-1');

    await app.inject({ method: 'POST', url: '/status-metrics/reset' });

    expect(statusServiceFor(prisma).getMetrics().totalRequests).toBe(0);
  });
});

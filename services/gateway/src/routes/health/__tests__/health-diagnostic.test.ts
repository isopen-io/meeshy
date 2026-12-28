/**
 * @jest-environment node
 *
 * `GET /health` est appelée sans identité et hors du limiteur de débit : elle coûte peu, et n'apprend rien à qui passe.
 */
import { describe, it, expect, jest } from '@jest/globals';
import Fastify from 'fastify';
import { healthDiagnosticRoute } from '../diagnostic';

const mount = async (ping: () => Promise<unknown>) => {
  const app = Fastify({ logger: false });
  const prisma = { $runCommandRaw: jest.fn(ping), user: { count: jest.fn(async () => 4_821) } };
  healthDiagnosticRoute(app, { prisma: prisma as never, translationService: { healthCheck: async () => true } });
  await app.ready();
  return { app, prisma };
};

describe('GET /health', () => {
  it('dit que la base répond, sans compter ni publier les comptes', async () => {
    const { app, prisma } = await mount(async () => ({ ok: 1 }));
    const response = await app.inject('/health');

    expect(response.statusCode).toBe(200);
    expect(response.json().services.database).toEqual({ status: 'up' });
    expect(response.json().services.translation).toEqual({ status: 'up' });
    expect(prisma.user.count).not.toHaveBeenCalled();
    await app.close();
  });

  it('dix appels simultanés ne font qu’un ping', async () => {
    const { app, prisma } = await mount(async () => ({ ok: 1 }));
    await Promise.all(Array.from({ length: 10 }, () => app.inject('/health')));

    expect(prisma.$runCommandRaw).toHaveBeenCalledTimes(1);
    await app.close();
  });

  it('une base coupée rend 503, sans l’adresse que porte l’erreur du pilote', async () => {
    const { app } = await mount(async () => { throw new Error('Server selection timeout: mongo-interne:27017'); });
    const response = await app.inject('/health');

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ status: 'unhealthy', timestamp: expect.any(String) });
    await app.close();
  });
});

/**
 * F2 (audit adversarial de #18749) — la clé Redis du limiteur de débit d'une route de SANTÉ (chute, malaise, pas du jour #18750)
 * ne dit ni la santé ni le compte : `me:unwell:d:user:<id>` disait, pendant une minute et en clair, « cette
 * personne vient de déclarer ou de lever un malaise ». Le témoin traverse le VRAI limiteur monté par la route,
 * sur un Redis qui consigne les clés qu'on lui demande d'incrémenter.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';

jest.mock('../../../../utils/logger', () => ({ logError: jest.fn(), logger: { warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn() } }));

import Fastify from 'fastify';
import healthFallMeRoutes from '../../../../routes/me/health-fall';
import healthUnwellMeRoutes from '../../../../routes/me/health-unwell';
import deviceActivityMeRoutes from '../../../../routes/me/device-activity';
import callAvailabilityMeRoutes from '../../../../routes/me/call-availability';

const USER = '6900000000000000000000e1';
const HEALTH_WORDS = /fall|unwell|malaise|chute|health|sant|activit|step|pas:/i;

function redisQuiConsigne() {
  const keys: string[] = [];
  const pipeline = () => {
    const chain = {
      incr: (key: string) => { keys.push(key); return chain; },
      incrby: (key: string) => { keys.push(key); return chain; },
      pttl: () => chain,
      exec: async () => [[null, 1], [null, 60_000]],
    };
    return chain;
  };
  return { keys, redis: { pipeline, multi: pipeline, pexpire: async () => 1, get: async () => null, pttl: async () => -2, exists: async () => 0 } };
}

async function appli() {
  const { keys, redis } = redisQuiConsigne();
  const app = Fastify();
  app.decorate('redis', redis as never);
  app.decorate('prisma', {} as never);
  app.decorate('authenticate', async (request: { user?: unknown; authContext?: unknown }) => {
    request.user = { userId: USER };
    request.authContext = { userId: USER, type: 'registered' };
  });
  await app.register(healthFallMeRoutes, { prefix: '/api/v1/me' });
  await app.register(healthUnwellMeRoutes, { prefix: '/api/v1/me' });
  await app.register(deviceActivityMeRoutes, { prefix: '/api/v1/me' });
  await app.register(callAvailabilityMeRoutes, { prefix: '/api/v1/me' });
  await app.ready();
  return { app, keys };
}

describe('F2 — le limiteur d\'une route de santé ne nomme ni la santé ni le compte', () => {
  it.each([
    ['POST', '/api/v1/me/health/unwell', { state: 'unwell' }],
    ['DELETE', '/api/v1/me/health/unwell', undefined],
    ['GET', '/api/v1/me/health/unwell/settings', undefined],
    ['POST', '/api/v1/me/health/fall', { detectedAt: new Date().toISOString() }],
    ['GET', '/api/v1/me/health/fall/settings', undefined],
    ['POST', '/api/v1/me/device/activity', { day: '2026-12-04', steps: 6400, timezone: 'UTC' }],
    ['GET', '/api/v1/me/device/activity/settings', undefined],
    ['PUT', '/api/v1/me/call-availability', { until: 'hour', timezone: 'UTC' }],
    ['DELETE', '/api/v1/me/call-availability', undefined],
    ['GET', '/api/v1/me/call-availability', undefined],
  ] as const)('%s %s', async (method, url, payload) => {
    const { app, keys } = await appli();
    await app.inject({ method, url, ...(payload ? { payload } : {}) });
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) {
      expect(key).not.toMatch(HEALTH_WORDS);
      expect(key.toLowerCase()).not.toContain(USER);
    }
    await app.close();
  });

  it('chaque route garde son propre seau, stable d\'une requête à l\'autre', async () => {
    const { app, keys } = await appli();
    await app.inject({ method: 'GET', url: '/api/v1/me/health/unwell/settings' });
    await app.inject({ method: 'GET', url: '/api/v1/me/health/unwell/settings' });
    await app.inject({ method: 'GET', url: '/api/v1/me/health/fall/settings' });
    expect(keys[0]).toBe(keys[1]);
    expect(keys[2]).not.toBe(keys[0]);
    await app.close();
  });
});

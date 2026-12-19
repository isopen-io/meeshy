/**
 * `GET /relations/locations` (#21322) : la carte de mes proches porte des positions. Elle ne
 * survit dans aucun cache, ni partagé ni celui de l'appareil — `private, no-store`, comme
 * `/locations/mine`.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import Fastify from 'fastify';

jest.mock('../../../../utils/logger', () => ({ logError: jest.fn(), logger: { warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn() } }));
jest.mock('../../../../services/sharedLocation/relativesMap', () => ({
  composeRelativesMap: jest.fn(async () => ({ locations: [] })),
}));

import { registerRelationLocations } from '../../../../routes/relations/locations';
import { conditionalGetOnSend } from '../../../../utils/etag';

const MOI = '6300000000000000000000a1';

async function appli() {
  const app = Fastify();
  app.decorate('prisma', {} as never);
  app.decorate('authenticate', async (request: unknown) => {
    (request as { user: { userId: string } }).user = { userId: MOI };
  });
  app.addHook('onSend', conditionalGetOnSend);
  registerRelationLocations(app as never);
  await app.ready();
  return app;
}

describe('la carte de mes proches ne se met en cache nulle part (#21322)', () => {
  it('test_relationLocations_success_answersPrivateNoStore', async () => {
    const app = await appli();
    const res = await app.inject({ method: 'GET', url: '/locations' });
    await app.close();

    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
  });

  it('test_relationLocations_unreadableBbox_isRefusedBeforeAnyRead', async () => {
    const app = await appli();
    const res = await app.inject({ method: 'GET', url: '/locations?bbox=1,2,3' });
    await app.close();

    expect(res.statusCode).toBe(400);
  });
});

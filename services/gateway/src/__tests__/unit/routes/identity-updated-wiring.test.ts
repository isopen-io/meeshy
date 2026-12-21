/**
 * #23310 — chaque écriture qui change la VERSION d'identité d'un compte annonce
 * `user:identity-updated` : le contour (`PUT /me/profile-decor` avec `avatarRing`),
 * et tout `user:updated` qui porte le nom, le pseudo ou l'avatar (le relais unique
 * `NotificationService.emitUserUpdated`, que les routes de profil, d'avatar, de
 * pseudo et d'administration empruntent). Une bannière seule n'annonce rien.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import Fastify, { type FastifyInstance } from 'fastify';

const mockAnnounce = jest.fn<(fastify: unknown, params: { userId: string }) => Promise<void>>(async () => undefined);
const mockEmit = jest.fn<(deps: unknown, params: { userId: string }) => Promise<void>>(async () => undefined);
const mockEmitUserUpdated = jest.fn<(deps: unknown, params: unknown) => Promise<void>>(async () => undefined);

jest.mock('../../../services/notifications/identity-updated', () => ({
  ...(jest.requireActual('../../../services/notifications/identity-updated') as object),
  announceIdentityUpdated: (fastify: unknown, params: { userId: string }) => mockAnnounce(fastify, params),
  emitIdentityUpdated: (deps: unknown, params: { userId: string }) => mockEmit(deps, params),
}));
jest.mock('../../../services/notifications/user-updated-payload', () => ({
  ...(jest.requireActual('../../../services/notifications/user-updated-payload') as object),
  emitUserUpdatedToPartners: (deps: unknown, params: unknown) => mockEmitUserUpdated(deps, params),
}));
jest.mock('../../../services/notifications/profile-changed', () => ({
  ...(jest.requireActual('../../../services/notifications/profile-changed') as object),
  announceProfileChanged: jest.fn(async () => undefined),
}));

import profileDecorRoutes from '../../../routes/me/profile-decor';
import { buildPackIndex } from '../../../services/packs/PackIndex';
import { NotificationService } from '../../../services/notifications/NotificationService';

const USER = '507f1f77bcf86cd799439011';
const INDEX = buildPackIndex({ registries: [[]], retained: [], contractItemKeys: () => [] });

async function boot(): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  app.decorate('prisma', {
    user: { update: jest.fn(async () => ({ equippedAvatarRing: null, equippedBanner: null, equippedBannerFrame: null })) },
    userPackOwnership: { findMany: jest.fn(async () => []) },
  } as never);
  app.decorate('socketIOHandler', null as never);
  app.decorate('authenticate', async (request: { authContext?: unknown }) => {
    request.authContext = { isAuthenticated: true, registeredUser: { id: USER, role: 'USER' }, userId: USER };
  });
  await app.register(profileDecorRoutes, { index: INDEX });
  await app.ready();
  return app;
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('PUT /profile-decor', () => {
  it('un contour équipé ou retiré annonce l’identité changée', async () => {
    const app = await boot();
    const res = await app.inject({ method: 'PUT', url: '/profile-decor', payload: { avatarRing: null } });
    expect(res.statusCode).toBe(200);
    expect(mockAnnounce).toHaveBeenCalledWith(expect.anything(), { userId: USER });
    await app.close();
  });

  it('une bannière seule ne change pas la version et n’annonce rien', async () => {
    const app = await boot();
    const res = await app.inject({ method: 'PUT', url: '/profile-decor', payload: { banner: null } });
    expect(res.statusCode).toBe(200);
    expect(mockAnnounce).not.toHaveBeenCalled();
    await app.close();
  });
});

describe('NotificationService.emitUserUpdated', () => {
  const service = () => {
    const io = { to: jest.fn(() => ({ emit: jest.fn() })), emit: jest.fn() };
    const svc = new NotificationService({} as never);
    svc.setSocketIO(io as never);
    return svc;
  };

  it.each([
    ['le nom', { displayName: 'B', username: 'b', firstName: null, lastName: null }],
    ['l’avatar', { avatar: 'https://x/a.png' }],
  ])('%s annonce aussi l’identité changée', async (_label, changes) => {
    await service().emitUserUpdated({ userId: USER, changes });
    expect(mockEmitUserUpdated).toHaveBeenCalled();
    expect(mockEmit).toHaveBeenCalledWith(expect.anything(), { userId: USER });
  });

  it('la bannière ou l’accent seuls n’annoncent pas l’identité', async () => {
    await service().emitUserUpdated({ userId: USER, changes: { banner: 'https://x/b.png', profileAccentColor: null } });
    expect(mockEmitUserUpdated).toHaveBeenCalled();
    expect(mockEmit).not.toHaveBeenCalled();
  });

  it('un user:updated en échec n’emporte pas l’annonce d’identité, et l’échec remonte toujours', async () => {
    mockEmitUserUpdated.mockRejectedValueOnce(new Error('partners down'));
    await expect(service().emitUserUpdated({ userId: USER, changes: { avatar: 'https://x/a.png' } })).rejects.toThrow('partners down');
    expect(mockEmit).toHaveBeenCalledWith(expect.anything(), { userId: USER });
  });
});

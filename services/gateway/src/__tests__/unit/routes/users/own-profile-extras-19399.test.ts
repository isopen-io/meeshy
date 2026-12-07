/**
 * #19399 — CHANGER MA BIO, MA VILLE, MA VOIX PUBLIQUE OU MES ADRESSES SE VOIT
 * AUSSITÔT SUR MES AUTRES APPAREILS.
 *
 * `profile:updated` ne portait que les langues, le nom, la photo, la bannière et
 * l'accent. Le témoin branche de VRAIES sockets : deux appareils du compte
 * (A1 écrit, A2 attend) et un autre compte (B). Ce qui compte est ce que A2
 * REÇOIT — et que B ne reçoit jamais rien.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, afterEach } from '@jest/globals';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { createServer, type Server as HTTPServer } from 'http';
import type { AddressInfo } from 'net';
import { Server as SocketIOServer } from 'socket.io';
import { io as connect, type Socket as ClientSocket } from 'socket.io-client';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { profileUpdatedEventDataSchema, type ProfileUpdatedEventData } from '@meeshy/shared/types/own-profile-sync';

jest.mock('../../../../utils/logger', () => ({
  ...(jest.requireActual('../../../../utils/logger') as object),
  logError: jest.fn(),
  logWarn: jest.fn(),
}));
jest.mock('../../../../utils/logger-enhanced.js', () => ({
  enhancedLogger: { child: jest.fn(() => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() })) },
}));
jest.mock('../../../../middleware/auth', () => ({
  authUserCacheKey: jest.fn((id: string) => `auth:user:${id}`),
  createUnifiedAuthMiddleware: jest.fn(() => async () => {}),
}));
jest.mock('../../../../services/CacheStore', () => ({
  getCacheStore: jest.fn(() => ({ del: jest.fn(async () => undefined) })),
}));
jest.mock('../../../../utils/withMutationLog', () => ({
  ...(jest.requireActual('../../../../utils/withMutationLog') as object),
  withMutationLog: jest.fn(({ op }: { op: () => unknown }) => op()),
}));
jest.mock('../../../../routes/auth/types', () => ({
  formatUserResponse: jest.fn((u: Record<string, unknown>) => ({ ...u })),
}));
jest.mock('../../../../services/notifications/profile-changed', () => ({
  ...(jest.requireActual('../../../../services/notifications/profile-changed') as object),
  announceProfileChanged: jest.fn(async () => undefined),
}));
jest.mock('../../../../services/profile-addresses/ProfileAddressService', () => ({
  ProfileAddressService: jest.fn().mockImplementation(() => ({
    list: async () => [],
    create: async () => ({ ok: true, value: { id: 'addr-1' } }),
    reorder: async () => ({ ok: true, value: [] }),
    update: async () => ({ ok: true, value: { id: 'addr-1' } }),
    remove: async () => ({ ok: true, value: { deleted: true } }),
  })),
}));

import { updateUserProfile } from '../../../../routes/users/profile';
import { meAddressRoutes } from '../../../../routes/users/me-addresses';
import { ownProfileUpdatedPayload, ownProfileSnapshotChanged } from '../../../../routes/users/own-profile-sync';

const ALICE = '507f1f77bcf86cd799439011';
const BOB = '507f1f77bcf86cd799439022';
const WRITTEN_AT = new Date('2026-12-07T09:30:00.000Z');

const aliceRow = (overrides: Record<string, unknown> = {}) => ({
  id: ALICE,
  username: 'alice',
  displayName: 'Alice Cooper',
  firstName: 'Alice',
  lastName: 'Cooper',
  email: 'alice@example.com',
  phoneNumber: '+33600000000',
  password: 'hash',
  avatar: null,
  banner: null,
  bio: '',
  city: null,
  cityCircle: null,
  profileAccentColor: null,
  systemLanguage: 'fr',
  regionalLanguage: null,
  customDestinationLanguage: null,
  deviceLocale: 'fr',
  updatedAt: WRITTEN_AT,
  ...overrides,
});

type Live = { readonly http: HTTPServer; readonly io: SocketIOServer; readonly clients: readonly ClientSocket[] };
const opened: Live[] = [];

afterEach(() => {
  opened.splice(0).forEach(({ http, io, clients }) => {
    clients.forEach((client) => client.close());
    void io.close();
    http.close();
  });
});

const liveSockets = async (accounts: readonly string[]): Promise<Live> => {
  const http = createServer();
  const io = new SocketIOServer(http);
  io.on('connection', (socket) => {
    void socket.join(ROOMS.user(String(socket.handshake.auth.userId)));
    socket.emit('test:joined');
  });
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
  const { port } = http.address() as AddressInfo;
  const clients = await Promise.all(
    accounts.map(
      (userId) =>
        new Promise<ClientSocket>((resolve) => {
          const client = connect(`http://127.0.0.1:${port}`, { transports: ['websocket'], reconnection: false, auth: { userId } });
          client.on('test:joined', () => resolve(client));
        }),
    ),
  );
  const live = { http, io, clients };
  opened.push(live);
  return live;
};

const record = (client: ClientSocket): (() => readonly ProfileUpdatedEventData[]) => {
  const received: ProfileUpdatedEventData[] = [];
  client.on(SERVER_EVENTS.PROFILE_UPDATED, (data: ProfileUpdatedEventData) => received.push(data));
  return () => received;
};
const settle = (ms = 150) => new Promise((resolve) => setTimeout(resolve, ms));

async function buildApp(params: {
  readonly route: (app: FastifyInstance) => Promise<void>;
  readonly io: SocketIOServer;
  readonly stored: Record<string, unknown>;
  readonly served?: Record<string, unknown>;
  readonly voiceRows?: number;
  readonly voiceModel?: { voicePublicAt: Date | null; referenceAudioUrl: string | null; totalDurationMs: number | null } | null;
}) {
  const app = Fastify({ logger: false });
  const prisma = {
    userPreferences: { findMany: jest.fn(async () => []), upsert: jest.fn(async () => ({ id: 'p' })) },
    userPreference: { findMany: jest.fn(async () => []) },
    userVoiceModel: {
      updateMany: jest.fn(async () => ({ count: params.voiceRows ?? 0 })),
      findUnique: jest.fn(async () => params.voiceModel ?? null),
    },
    participant: { updateMany: jest.fn(async () => ({ count: 0 })) },
    user: {
      findUnique: jest.fn(async () => params.stored),
      findFirst: jest.fn(async () => null),
      update: jest.fn(async () => params.served ?? params.stored),
    },
  };
  app.decorate('prisma', prisma as never);
  app.decorate('authenticate', async (req: FastifyRequest) => {
    (req as unknown as { authContext: unknown }).authContext = {
      isAuthenticated: true,
      userId: ALICE,
      registeredUser: { id: ALICE, role: 'USER', username: 'alice' },
    };
  });
  app.decorate('mutationLogService', { recordOrReturn: jest.fn(async () => ({ id: 'log' })) } as never);
  app.decorate('notificationService', { emitUserUpdated: jest.fn(async () => undefined) } as never);
  app.decorate('socketIOHandler', {
    getManager: () => ({ getIO: () => params.io, refreshUserResolvedLanguages: jest.fn(), refreshUserTypingIdentity: jest.fn() }),
  } as never);
  await params.route(app as unknown as FastifyInstance);
  await app.ready();
  return { app, prisma };
}

describe('#19399 — la charge propre porte la bio, la ville et son cercle, rien d’autre', () => {
  it('bio, city, cityCircle voyagent avec l’instantané ; ni e-mail ni téléphone', () => {
    const payload = ownProfileUpdatedPayload(aliceRow({ bio: 'Bonjour', city: 'Lyon', cityCircle: 'FRIEND' }));

    expect(payload?.profile).toMatchObject({ bio: 'Bonjour', city: 'Lyon', cityCircle: 'FRIEND' });
    expect(JSON.stringify(payload)).not.toMatch(/alice@example|\+33600|password/);
    expect(profileUpdatedEventDataSchema.parse(payload)).toEqual(payload);
  });

  it('la ville et son cercle partent tels que GET /me les sert : ville rognée, cercle hors échelle ⇒ moi seul', () => {
    const payload = ownProfileUpdatedPayload(aliceRow({ city: '  Lyon  ', cityCircle: 'EVERYONE' }));

    expect(payload?.profile).toMatchObject({ city: 'Lyon', cityCircle: null });
  });

  it('une ville faite de blancs part effacée, comme GET /me la sert', () => {
    expect(ownProfileUpdatedPayload(aliceRow({ city: '   ', cityCircle: 'FRIEND' }))?.profile).toMatchObject({ city: null, cityCircle: 'FRIEND' });
  });

  it.each([['bio', 'Autre bio'], ['city', 'Paris'], ['cityCircle', 'CLOSE']])('un %s différent est un changement', (field, value) => {
    expect(ownProfileSnapshotChanged(aliceRow(), aliceRow({ [field]: value }))).toBe(true);
  });

  it('une trame d’un serveur d’avant (sans les clés neuves) reste valide : une clé absente ne dit rien', () => {
    const legacy = {
      userId: ALICE,
      updatedAt: WRITTEN_AT.toISOString(),
      profile: { systemLanguage: 'fr', regionalLanguage: null, customDestinationLanguage: null, displayName: null, firstName: 'A', lastName: 'B', username: 'ab', avatar: null, banner: null },
    };

    expect(profileUpdatedEventDataSchema.safeParse(legacy).success).toBe(true);
  });
});

describe('#19399 — PATCH /users/me : bio, ville, cercle, voix publique atteignent mes autres appareils seulement', () => {
  it('changer la bio : A2 reçoit un profile:updated avec la bio ; B ne reçoit rien', async () => {
    const { io, clients } = await liveSockets([ALICE, ALICE, BOB]);
    const a2 = record(clients[1]);
    const b = record(clients[2]);
    const { app } = await buildApp({ route: updateUserProfile, io, stored: aliceRow(), served: aliceRow({ bio: 'Bonjour' }) });

    const res = await app.inject({ method: 'PATCH', url: '/users/me', payload: { bio: 'Bonjour' } });
    await settle();

    expect(res.statusCode).toBe(200);
    expect(a2()).toHaveLength(1);
    expect(a2()[0].profile.bio).toBe('Bonjour');
    expect(b()).toHaveLength(0);
  });

  it('changer la ville et son cercle : l’instantané porte les deux', async () => {
    const { io, clients } = await liveSockets([ALICE, ALICE]);
    const a2 = record(clients[1]);
    const { app } = await buildApp({ route: updateUserProfile, io, stored: aliceRow(), served: aliceRow({ city: 'Lyon', cityCircle: 'FRIEND' }) });

    await app.inject({ method: 'PATCH', url: '/users/me', payload: { city: 'Lyon', cityCircle: 'FRIEND' } });
    await settle();

    expect(a2()).toHaveLength(1);
    expect(a2()[0].profile).toMatchObject({ city: 'Lyon', cityCircle: 'FRIEND' });
  });

  it('une bio renvoyée à l’identique n’annonce rien', async () => {
    const { io, clients } = await liveSockets([ALICE, ALICE]);
    const a2 = record(clients[1]);
    const { app } = await buildApp({ route: updateUserProfile, io, stored: aliceRow({ bio: 'Bonjour' }) });

    await app.inject({ method: 'PATCH', url: '/users/me', payload: { bio: 'Bonjour' } });
    await settle();

    expect(a2()).toHaveLength(0);
  });

  it('rendre ma voix publique : A2 reçoit voicePublic: true, B rien', async () => {
    const { io, clients } = await liveSockets([ALICE, ALICE, BOB]);
    const a2 = record(clients[1]);
    const b = record(clients[2]);
    const { app } = await buildApp({
      route: updateUserProfile,
      io,
      stored: aliceRow(),
      voiceRows: 1,
      voiceModel: { voicePublicAt: WRITTEN_AT, referenceAudioUrl: 'voices/alice.wav', totalDurationMs: 4200 },
    });

    await app.inject({ method: 'PATCH', url: '/users/me', payload: { voicePublic: true } });
    await settle();

    expect(a2().map((event) => event.profile.voicePublic)).toEqual([true]);
    expect(b()).toHaveLength(0);
  });

  it('une voix rendue publique SANS échantillon part « privée », comme GET /me la sert — jamais la valeur du corps', async () => {
    const { io, clients } = await liveSockets([ALICE, ALICE]);
    const a2 = record(clients[1]);
    const { app } = await buildApp({
      route: updateUserProfile,
      io,
      stored: aliceRow(),
      voiceRows: 1,
      voiceModel: { voicePublicAt: WRITTEN_AT, referenceAudioUrl: null, totalDurationMs: null },
    });

    await app.inject({ method: 'PATCH', url: '/users/me', payload: { voicePublic: true } });
    await settle();

    expect(a2().map((event) => event.profile.voicePublic)).toEqual([false]);
  });

  it('un modèle vocal illisible après l’écriture n’affirme rien : rien ne part, jamais la valeur du corps', async () => {
    const { io, clients } = await liveSockets([ALICE, ALICE]);
    const a2 = record(clients[1]);
    const { app, prisma } = await buildApp({ route: updateUserProfile, io, stored: aliceRow(), voiceRows: 1 });
    prisma.userVoiceModel.findUnique.mockImplementation(async () => {
      throw new Error('lecture perdue');
    });

    const res = await app.inject({ method: 'PATCH', url: '/users/me', payload: { voicePublic: true } });
    await settle();

    expect(res.statusCode).toBe(200);
    expect(a2()).toHaveLength(0);
  });

  it('une voix publique sans modèle vocal (0 ligne touchée) n’annonce rien', async () => {
    const { io, clients } = await liveSockets([ALICE, ALICE]);
    const a2 = record(clients[1]);
    const { app } = await buildApp({ route: updateUserProfile, io, stored: aliceRow(), voiceRows: 0 });

    await app.inject({ method: 'PATCH', url: '/users/me', payload: { voicePublic: true } });
    await settle();

    expect(a2()).toHaveLength(0);
  });
});

describe('#19399 — Mes adresses : chaque écriture acceptée porte addressesUpdatedAt vers mes autres appareils', () => {
  it.each([
    ['POST', '/users/me/addresses', { url: 'https://example.com', title: 'Site' }],
    ['PATCH', '/users/me/addresses/addr-1', { title: 'Autre' }],
    ['PUT', '/users/me/addresses/order', { ids: [] }],
    ['DELETE', '/users/me/addresses/addr-1', undefined],
  ] as const)('%s %s : A2 reçoit l’instantané + addressesUpdatedAt, B rien', async (method, url, payload) => {
    const { io, clients } = await liveSockets([ALICE, ALICE, BOB]);
    const a2 = record(clients[1]);
    const b = record(clients[2]);
    const { app } = await buildApp({ route: meAddressRoutes, io, stored: aliceRow() });

    await app.inject({ method, url, payload });
    await settle();

    expect(a2()).toHaveLength(1);
    expect(Number.isNaN(Date.parse(String(a2()[0].addressesUpdatedAt)))).toBe(false);
    expect(profileUpdatedEventDataSchema.parse(a2()[0])).toEqual(a2()[0]);
    expect(JSON.stringify(a2()[0])).not.toMatch(/alice@example|\+33600/);
    expect(b()).toHaveLength(0);
  });
});

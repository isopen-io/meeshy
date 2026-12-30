/**
 * AUDIT ADVERSARIAL — lot « reprise-passerelle » (#19352), tête c2fa941d12.
 *
 * Le contrat de `profile:updated` (`@meeshy/shared/types/own-profile-sync`) :
 * « un événement perdu est réparé par le suivant, et deux événements reçus dans
 * le désordre s'arbitrent par `updatedAt` ». Le lot ne diffuse plus que si la
 * ligne écrite DIFFÈRE de la ligne lue avant l'écriture. Ces deux témoins
 * montrent deux chemins où l'autre appareil garde un instantané que la base a
 * quitté, alors que `dev` (avant le lot) y convergeait.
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
import type { ProfileUpdatedEventData } from '@meeshy/shared/types/own-profile-sync';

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

jest.mock('../../../../routes/auth/types', () => ({
  formatUserResponse: jest.fn((u: Record<string, unknown>) => ({ ...u, formatted: true })),
}));

import { updateUserProfile } from '../../../../routes/users/profile';
import { MutationLogService } from '../../../../services/MutationLogService';

const ALICE = '507f1f77bcf86cd799439011';
const T0 = new Date('2026-12-06T10:00:00.000Z');

const aliceRow = (overrides: Record<string, unknown> = {}) => ({
  id: ALICE,
  username: 'alice',
  displayName: 'Alice Cooper',
  firstName: 'Alice',
  lastName: 'Cooper',
  email: 'alice@example.com',
  phoneNumber: '+33600000000',
  role: 'USER',
  avatar: null,
  banner: null,
  bio: '',
  city: null,
  cityCircle: null,
  profileAccentColor: '#FF2E63',
  systemLanguage: 'fr',
  regionalLanguage: null,
  customDestinationLanguage: null,
  deviceLocale: 'fr',
  preferences: null,
  updatedAt: T0,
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

const recordProfileUpdates = (client: ClientSocket): (() => readonly ProfileUpdatedEventData[]) => {
  const received: ProfileUpdatedEventData[] = [];
  client.on(SERVER_EVENTS.PROFILE_UPDATED, (data: ProfileUpdatedEventData) => received.push(data));
  return () => received;
};

/** Ce que l'autre appareil AFFICHE : le dernier instantané reçu, au sens de l'arbitrage par `updatedAt`. */
const displayedBy = (received: readonly ProfileUpdatedEventData[]) =>
  [...received].sort((a, b) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt)).at(-1)?.profile;

const settle = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => { resolve = r; });
  return { promise, resolve };
};

/** Une base en mémoire : une seule ligne `User`, un journal de mutation à index unique. */
function memoryStore(params: {
  readonly parkUpdateWhen?: (data: Record<string, unknown>) => boolean;
  readonly failLogConclusionOnce?: boolean;
  readonly throwAfterApplyOnce?: boolean;
}) {
  let throwAfterApply = params.throwAfterApplyOnce === true;
  let row: Record<string, unknown> = aliceRow();
  let tick = 0;
  const parked = deferred();
  const release = deferred();
  let parkPending = params.parkUpdateWhen !== undefined;
  let failConclusion = params.failLogConclusionOnce === true;
  const log = new Map<string, { resultId: string | null; kind: string; createdAt: Date }>();
  const keyOf = (where: { userId_clientMutationId: { userId: string; clientMutationId: string } }) =>
    `${where.userId_clientMutationId.userId}:${where.userId_clientMutationId.clientMutationId}`;

  const prisma = {
    userPreferences: { findMany: jest.fn(async () => []), upsert: jest.fn(async () => ({ id: 'prefs' })) },
    userPreference: { findMany: jest.fn(async () => []) },
    userVoiceModel: { updateMany: jest.fn(async () => ({ count: 0 })) },
    participant: { updateMany: jest.fn(async () => ({ count: 0 })) },
    user: {
      findUnique: jest.fn(async () => ({ ...row })),
      findFirst: jest.fn(async () => null),
      update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        if (parkPending && params.parkUpdateWhen?.(data)) {
          parkPending = false;
          parked.resolve();
          await release.promise;
        }
        tick += 1;
        row = { ...row, ...data, updatedAt: new Date(T0.getTime() + tick * 1000) };
        if (throwAfterApply) {
          throwAfterApply = false;
          throw Object.assign(new Error('write acknowledged, read-back lost'), { code: 'P1017' });
        }
        return { ...row };
      }),
    },
    mutationLog: {
      findUnique: jest.fn(async ({ where }: { where: never }) => log.get(keyOf(where)) ?? null),
      create: jest.fn(async ({ data }: { data: { userId: string; clientMutationId: string; kind: string } }) => {
        const key = `${data.userId}:${data.clientMutationId}`;
        if (log.has(key)) throw Object.assign(new Error('unique'), { code: 'P2002' });
        log.set(key, { resultId: null, kind: data.kind, createdAt: new Date() });
        return {};
      }),
      update: jest.fn(async ({ where, data }: { where: never; data: Record<string, unknown> }) => {
        if (failConclusion && data.resultId !== undefined) {
          failConclusion = false;
          throw new Error('mongo blip');
        }
        const key = keyOf(where);
        log.set(key, { ...log.get(key)!, ...(data as object) } as never);
        return {};
      }),
      delete: jest.fn(async ({ where }: { where: never }) => { log.delete(keyOf(where)); return {}; }),
    },
  };
  return {
    prisma,
    current: () => row,
    parked: parked.promise,
    release: release.resolve,
    /** La file iOS reprend une ligne en vol au-delà du TTL de réservation : la réservation est alors abandonnée. */
    /** Un processus mort entre l'écriture et la conclusion : la ligne est écrite, la réservation du cmid reste sans résultat. */
    seedAbandonedReservation: (userId: string, clientMutationId: string) => {
      log.set(`${userId}:${clientMutationId}`, { resultId: null, kind: 'updateProfile', createdAt: new Date(Date.now() - 3 * 60 * 1000) });
    },
    ageReservations: () => log.forEach((entry) => { entry.createdAt = new Date(Date.now() - 3 * 60 * 1000); }),
  };
}

async function appOver(store: ReturnType<typeof memoryStore>, io: SocketIOServer, cmid?: string): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  app.decorate('prisma', store.prisma as never);
  app.decorate('authenticate', async (req: FastifyRequest) => {
    (req as unknown as { authContext: unknown }).authContext = {
      isAuthenticated: true,
      userId: ALICE,
      registeredUser: { id: ALICE, role: 'USER', username: 'alice' },
    };
    (req as unknown as { clientMutationId?: string }).clientMutationId = cmid;
  });
  app.decorate('mutationLogService', new MutationLogService(store.prisma as never) as never);
  app.decorate('notificationService', { emitUserUpdated: jest.fn(async () => undefined) } as never);
  app.decorate('socketIOHandler', {
    getManager: () => ({ getIO: () => io, refreshUserResolvedLanguages: jest.fn(), refreshUserTypingIdentity: jest.fn() }),
  } as never);
  await updateUserProfile(app);
  await app.ready();
  return app;
}

describe('ATTAQUE — profile:updated ne converge plus vers la base', () => {
  it('course : l’iOS publié renvoie ses noms (périmés) pendant qu’un autre appareil renomme — la base garde l’ancien nom, l’autre appareil affiche le nouveau', async () => {
    const { io, clients } = await liveSockets([ALICE]);
    const observer = recordProfileUpdates(clients[0]!);
    const store = memoryStore({ parkUpdateWhen: (data) => data.bio !== undefined });
    const app = await appOver(store, io);

    // Appareil 2 (iOS publié) : bio + noms renvoyés tels qu'il les tient. Sa lecture « avant » est faite, son écriture attend.
    const iosSave = app.inject({
      method: 'PATCH',
      url: '/users/me',
      payload: { firstName: 'Alice', lastName: 'Cooper', displayName: 'Alice Cooper', bio: 'Nouvelle bio' },
    });
    await store.parked;
    // Appareil 1 : renomme, de bout en bout, pendant ce temps.
    const rename = await app.inject({ method: 'PATCH', url: '/users/me', payload: { displayName: 'Alicia' } });
    expect(rename.statusCode).toBe(200);
    store.release();
    expect((await iosSave).statusCode).toBe(200);
    await settle(200);

    // La propriété, indépendante du correctif choisi : ce que l'autre appareil affiche est ce que la base porte.
    expect(displayedBy(observer())?.displayName).toBe(store.current().displayName);
    await app.close();
  });

  it('écriture faite, conclusion du journal en échec : elle se dit faite (200), et l’autre appareil a la nouvelle langue avant et après la reprise', async () => {
    const { io, clients } = await liveSockets([ALICE]);
    const observer = recordProfileUpdates(clients[0]!);
    const store = memoryStore({ failLogConclusionOnce: true });
    const app = await appOver(store, io, 'cmid_8d0f2b8e-5d1c-4b55-9a52-6a1ad0c0b001');

    const first = await app.inject({ method: 'PATCH', url: '/users/me', payload: { systemLanguage: 'en' } });
    expect(first.statusCode).toBe(200);
    expect(store.current().systemLanguage).toBe('en');
    await settle(200);
    expect(displayedBy(observer())?.systemLanguage).toBe('en');

    store.ageReservations();
    const retry = await app.inject({ method: 'PATCH', url: '/users/me', payload: { systemLanguage: 'en' } });
    expect(retry.statusCode).toBe(200);
    await settle(200);

    expect(displayedBy(observer())?.systemLanguage).toBe('en');
    await app.close();
  });

  it('écriture appliquée dont la réponse se perd (500), avec X-Client-Mutation-Id : l’autre appareil reçoit la nouvelle langue avant même la reprise', async () => {
    const { io, clients } = await liveSockets([ALICE]);
    const observer = recordProfileUpdates(clients[0]!);
    const store = memoryStore({ throwAfterApplyOnce: true });
    const app = await appOver(store, io, 'cmid_8d0f2b8e-5d1c-4b55-9a52-6a1ad0c0b003');

    const first = await app.inject({ method: 'PATCH', url: '/users/me', payload: { systemLanguage: 'en' } });
    expect(first.statusCode).toBe(500);
    expect(store.current().systemLanguage).toBe('en');
    await settle(200);
    expect(displayedBy(observer())?.systemLanguage).toBe('en');

    const retry = await app.inject({ method: 'PATCH', url: '/users/me', payload: { systemLanguage: 'en' } });
    expect(retry.statusCode).toBe(200);
    await settle(200);

    expect(displayedBy(observer())?.systemLanguage).toBe('en');
    await app.close();
  });

  it('écriture appliquée dont la réponse se perd (500), sans X-Client-Mutation-Id (web) : l’autre appareil reçoit la nouvelle langue', async () => {
    const { io, clients } = await liveSockets([ALICE]);
    const observer = recordProfileUpdates(clients[0]!);
    const store = memoryStore({ throwAfterApplyOnce: true });
    const app = await appOver(store, io);

    const first = await app.inject({ method: 'PATCH', url: '/users/me', payload: { systemLanguage: 'en' } });
    expect(first.statusCode).toBe(500);
    expect(store.current().systemLanguage).toBe('en');

    const retry = await app.inject({ method: 'PATCH', url: '/users/me', payload: { systemLanguage: 'en' } });
    expect(retry.statusCode).toBe(200);
    await settle(200);

    expect(displayedBy(observer())?.systemLanguage).toBe('en');
    await app.close();
  });

  it('un processus mort entre l’écriture et l’annonce : la reprise sur la réservation abandonnée annonce sans comparer', async () => {
    const { io, clients } = await liveSockets([ALICE]);
    const observer = recordProfileUpdates(clients[0]!);
    const store = memoryStore({});
    const cmid = 'cmid_8d0f2b8e-5d1c-4b55-9a52-6a1ad0c0b002';
    await store.prisma.user.update({ data: { systemLanguage: 'en' } });
    store.seedAbandonedReservation(ALICE, cmid);
    const app = await appOver(store, io, cmid);

    const retry = await app.inject({ method: 'PATCH', url: '/users/me', payload: { systemLanguage: 'en' } });
    expect(retry.statusCode).toBe(200);
    await settle(200);

    expect(displayedBy(observer())?.systemLanguage).toBe('en');
    await app.close();
  });
});

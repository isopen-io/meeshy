/**
 * Une application Fastify de TÉMOIN pour les routes de cercles (#13933) : les
 * routes de demande ET les routes `/relations`, sur le double EN MÉMOIRE de
 * `relationStore`, avec un `io` qui NOTE ce qui part à qui — c'est l'ÉTAT obtenu
 * et les émissions qui parlent, jamais la clause envoyée.
 */
import { withBlockRawRead } from './block-raw-read';
import { jest } from '@jest/globals';
import { notificationRawStore, type StoredNotification } from './notification-raw-store';
import Fastify from 'fastify';
import { relationStore, type RelationStore } from './user-relation-store';
import { clearPrivacyPreferencesCache } from '../../services/preferences/privacy-cache';
import { findManyIn } from './mongo-where';
import { withFriendRequestPassage } from './friend-request-passage';

export const MOI = '507f1f77bcf86cd799439011';
export const AUTRE = '507f1f77bcf86cd799439022';
export const TIERS = '507f1f77bcf86cd799439033';
export const NOW = new Date('2026-10-31T12:00:00Z');
export const DAY = 86_400_000;

export const PARTIE = (id: string) => ({
  id, username: `u${id.slice(-2)}`, firstName: 'A', lastName: 'B', displayName: `U${id.slice(-2)}`, avatar: null, isOnline: false, lastActiveAt: null,
});

export type Emission = { readonly room: string; readonly event: string; readonly payload: unknown };

export const lien = (grantedByLow: string, grantedByHigh: string, extra: Record<string, unknown> = {}) => ({
  id: 'aa0000000000000000000099',
  userLowId: MOI < AUTRE ? MOI : AUTRE,
  userHighId: MOI < AUTRE ? AUTRE : MOI,
  grantedByLow,
  grantedByHigh,
  origin: 'request',
  transitions: [],
  levelSince: new Date(NOW.getTime() - 100 * DAY),
  ...extra,
});

export const demande = (
  id: string, status: string, senderId = MOI, receiverId = AUTRE, extra: Record<string, unknown> = {},
) => ({ id, senderId, receiverId, status, createdAt: new Date(NOW.getTime() - DAY), updatedAt: new Date(NOW.getTime() - DAY), ...extra });

/** Une semaine ISO entière, chacun ayant écrit à l'autre : le jour porte un message dans chaque sens. */
export const semaineActive = (weeksAgo: number, userLowId: string, userHighId: string) => {
  const monday = new Date(Date.UTC(2026, 9, 26));
  const day = new Date(monday.getTime() - weeksAgo * 7 * DAY);
  return {
    userLowId, userHighId, day: day.toISOString().slice(0, 10),
    byLowMessage: 1, byHighMessage: 1,
  };
};

export type AppOptions = {
  /** Les lignes `Notification` déjà en base (#20542). */
  readonly notifications?: readonly StoredNotification[];
  readonly userId?: string;
  readonly demandes?: ReadonlyArray<Record<string, unknown>>;
  readonly liens?: ReadonlyArray<Record<string, unknown>>;
  readonly jours?: ReadonlyArray<Record<string, unknown>>;
  readonly bloques?: ReadonlyArray<string>;
  readonly naissances?: Readonly<Record<string, Date | null>>;
  readonly headers?: Readonly<Record<string, string>>;
  readonly cache?: Map<string, string>;
  /** Les lignes `RelationFeatureSetting` déjà écrites (consentements du rituel, réglages). */
  readonly reglages?: ReadonlyArray<Record<string, unknown>>;
  /** Le document `UserPreferences.privacy` de chaque compte (#19362). */
  readonly privacy?: Readonly<Record<string, Record<string, boolean>>>;
  /**
   * L'état de compte de chacun (#19571) : `isActive`, `deactivatedAt`, `deletedAt` posés sur sa ligne `User`.
   * Un identifiant hors de MOI, AUTRE et TIERS y ajoute un compte (#26659 : une liste de cinq cents liens).
   */
  readonly comptes?: Readonly<Record<string, Record<string, unknown>>>;
  /** La présence en base de chaque compte (#19539) : `isOnline` et `lastActiveAt`. */
  readonly presences?: Readonly<Record<string, { readonly isOnline: boolean; readonly lastActiveAt: Date | null }>>;
  /** Les comptes dont une socket est au premier plan, que le gestionnaire sert (#19539). Absent : pas de présence vivante. */
  readonly connectes?: readonly string[];
};

export type TestApp = {
  /** Les lignes `Notification` restées en base après les appels (#20542). */
  readonly notifications: () => readonly StoredNotification[];
  /** L'état des lignes `User` du double, pour qu'un témoin pose un blocage sans remplacer une requête. */
  readonly users: Map<string, Record<string, unknown>>;
  readonly store: RelationStore;
  readonly emissions: Emission[];
  readonly notifier: Record<string, jest.Mock>;
  readonly consents: Record<string, unknown>[];
  /** L'état des lignes `RelationFeatureSetting` après les appels. */
  readonly reglages: () => Record<string, unknown>[];
  /** Le double Prisma, pour qu'un témoin fasse ÉCHOUER une écriture précise. */
  readonly prisma: Readonly<Record<'friendRequest' | 'userRelation' | 'relationFeatureSetting', Record<string, unknown>>>;
  readonly call: (method: 'GET' | 'POST' | 'PATCH' | 'PUT', url: string, body?: unknown, as?: string) => Promise<{ status: number; body: any }>;
  readonly close: () => Promise<void>;
};

const CACHE = new Map<string, string>();

export async function buildRelationApp(
  register: (app: ReturnType<typeof Fastify>) => Promise<void>,
  options: AppOptions = {},
): Promise<TestApp> {
  clearPrivacyPreferencesCache();
  const store = relationStore({ friendRequests: options.demandes ?? [], relations: options.liens ?? [] });
  const emissions: Emission[] = [];
  const consents: Record<string, unknown>[] = [];
  const reglages: Record<string, unknown>[] = (options.reglages ?? []).map((r) => ({ ...r }));
  const reglageDe = (where: { ownerId?: unknown; otherId?: unknown }) =>
    reglages.filter((r) => r.ownerId === where.ownerId && r.otherId === where.otherId);
  const jours = [...(options.jours ?? [])];
  const notifier = {
    createFriendRequestNotification: jest.fn(async () => undefined),
    emitFriendRequestNew: jest.fn(),
    emitFriendRequestCancelled: jest.fn(),
    emitFriendRequestRejected: jest.fn(),
    emitFriendRequestAccepted: jest.fn(),
    retractFriendRequestNotifications: jest.fn(async () => undefined),
    markFriendRequestNotificationsAsRead: jest.fn(async () => undefined),
    createFriendAcceptedNotification: jest.fn(async () => undefined),
    createSystemNotification: jest.fn(async () => undefined),
  };
  const users = new Map<string, Record<string, unknown>>(
    [...new Set([MOI, AUTRE, TIERS, ...Object.keys(options.comptes ?? {})])].map((id) => [id, {
      id, role: 'USER', isActive: true, deletedAt: null, deactivatedAt: null,
      blockedUserIds: options.bloques && id === AUTRE ? [...options.bloques] : [],
      birthDate: options.naissances?.[id] ?? null, username: `u${id.slice(-2)}`, displayName: `U${id.slice(-2)}`,
      isOnline: false, lastActiveAt: null, ...(options.presences?.[id] ?? {}),
      ...(options.comptes?.[id] ?? {}),
    }]),
  );
  const notes = notificationRawStore(options.notifications ?? []);
  const prisma = {
    notification: notes.prisma.notification,
    user: withBlockRawRead({
      findUnique: jest.fn(async (args: { where: { id: string } }) => users.get(args.where.id) ?? null),
      findMany: jest.fn(findManyIn([...users.values()]).findMany),
      findFirst: jest.fn(async (args: { where: { OR: Array<{ id: string; blockedUserIds: { has: string } }> } }) =>
        args.where.OR.map((branch) => users.get(branch.id)).find((u, i) =>
          u !== undefined && ((u.blockedUserIds as string[]) ?? []).includes(args.where.OR[i].blockedUserIds.has),
        ) ?? null),
    }),
    friendRequest: {
      ...store.prisma.friendRequest,
      update: jest.fn(async (args: Parameters<typeof store.prisma.friendRequest.update>[0]) => {
        const row = await store.prisma.friendRequest.update(args);
        return { ...row, sender: PARTIE(String(row.senderId)), receiver: PARTIE(String(row.receiverId)) };
      }),
      create: jest.fn(async (args: Parameters<typeof store.prisma.friendRequest.create>[0]) => {
        const row = await store.prisma.friendRequest.create(args);
        return { ...row, sender: PARTIE(String(row.senderId)), receiver: PARTIE(String(row.receiverId)) };
      }),
    },
    userRelation: store.prisma.userRelation,
    userPreferences: {
      findMany: jest.fn(async (args: { where: { userId: { in: string[] } } }) =>
        Object.entries(options.privacy ?? {})
          .filter(([userId]) => args.where.userId.in.includes(userId))
          .map(([userId, privacy]) => ({ userId, privacy }))),
    },
    userPreference: { findMany: jest.fn(async () => []) },
    pairInteractionDay: { findMany: jest.fn(async () => jours) },
    relationFeatureSetting: {
      upsert: jest.fn(async (args: { where: { ownerId_otherId: { ownerId: string; otherId: string } }; create: Record<string, unknown>; update: Record<string, unknown> }) => {
        consents.push(args.create);
        const [found] = reglageDe(args.where.ownerId_otherId);
        if (found) return Object.assign(found, args.update);
        reglages.push({ ...args.create });
        return args.create;
      }),
      findUnique: jest.fn(async (args: { where: { ownerId_otherId: { ownerId: string; otherId: string } } }) => {
        const [found] = reglageDe(args.where.ownerId_otherId);
        return found ? { ...found } : null;
      }),
      updateMany: jest.fn(async (args: { where: { ownerId: string; otherId: string }; data: Record<string, unknown> }) => {
        const found = reglageDe(args.where);
        found.forEach((r) => Object.assign(r, args.data));
        return { count: found.length };
      }),
    },
    participant: { findMany: jest.fn(async () => []) },
    conversation: {
      findFirst: jest.fn(async () => null),
      create: jest.fn(async () => ({ id: 'convid00000000000000001', identifier: 'abc', type: 'direct' })),
    },
  };
  const io = {
    to: (room: string) => ({ emit: (event: string, payload: unknown) => { emissions.push({ room, event, payload }); } }),
  };
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('prisma', withFriendRequestPassage(prisma) as never);
  app.decorate('notificationService', notifier as never);
  app.decorate('socialEvents', null as never);
  app.decorate('redis', null as never);
  app.decorate('socketIOHandler', { getManager: () => ({
    getIO: () => io, joinUserToConversationRoom: async () => undefined,
    ...(options.connectes ? { isPresenceOnline: (id: string) => options.connectes!.includes(id) } : {}),
  }) } as never);
  let acting = options.userId ?? MOI;
  app.decorate('authenticate', async (req: object) => {
    Object.assign(req, {
      user: { userId: acting },
      authContext: { isAuthenticated: true, type: 'user', userId: acting, registeredUser: { id: acting, role: 'USER' } },
    });
  });
  await register(app);
  await app.ready();
  void CACHE;
  return {
    store, users, emissions, notifier, consents, prisma, notifications: notes.rows, reglages: () => reglages.map((r) => ({ ...r })),
    call: async (method, url, body, as) => {
      acting = as ?? options.userId ?? MOI;
      const res = await app.inject({
        method, url,
        headers: { 'content-type': 'application/json', ...(options.headers ?? {}) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
    },
    close: () => app.close(),
  };
}

/** Fige l'horloge sur `at` SANS toucher aux minuteries : Fastify et les doubles continuent de tourner. */
export function freezeClock(at: Date = NOW): void {
  jest.useFakeTimers({
    now: at,
    doNotFake: [
      'nextTick', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout',
      'queueMicrotask', 'performance', 'hrtime', 'requestAnimationFrame', 'cancelAnimationFrame',
      'requestIdleCallback', 'cancelIdleCallback',
    ],
  });
}

export const thawClock = (): void => { jest.useRealTimers(); };

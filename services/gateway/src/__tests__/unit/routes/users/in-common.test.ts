/**
 * « En commun » (#19200) : la fiche d'un autre sert nos communautés, nos amis et
 * nos médias en commun, chacun gardé par son cercle.
 *
 * Le double Prisme APPLIQUE les clauses `where` qu'il reçoit (un petit
 * évaluateur) : un faux qui rendrait ses lignes quelle que soit la requête
 * verdirait sur une lecture sans borne ou sans filtre de protection.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import Fastify, { type FastifyInstance } from 'fastify';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() }) },
}));

import { activeMembers } from '../../../../services/community-activity-reads';
import { getUserInCommon } from '../../../../routes/users/in-common';
import { clearPrivacyPreferencesCache } from '../../../../services/preferences/privacy-cache';
import { matchesNegation } from '../../../helpers/mongo-where';
import { aggregateRawIn } from '../../../helpers/raw-aggregate';

const V = '65a0000000000000000000a1'; // le lecteur
const T = '65a0000000000000000000b2'; // la cible
const F1 = '65a0000000000000000000c1';
const F2 = '65a0000000000000000000c2';
const F3 = '65a0000000000000000000c3';
const F4 = '65a0000000000000000000c4';
const F5 = '65a0000000000000000000c5';
const ONLY_T = '65a0000000000000000000c6';
const OUTSIDER = '65a0000000000000000000ff';

type AnyRow = Record<string, any>;

const matches = (row: AnyRow | null | undefined, where: AnyRow | undefined): boolean => {
  if (!where) return true;
  if (!row) return false;
  return Object.entries(where).every(([key, cond]) => {
    if (key === 'AND') return (cond as AnyRow[]).every((w) => matches(row, w));
    if (key === 'OR') return (cond as AnyRow[]).some((w) => matches(row, w));
    if (key === 'NOT') return matchesNegation(row, cond, matches);
    const value = row[key];
    if (cond === null) return key in row && value === null;
    if (cond instanceof Date) return value instanceof Date && value.getTime() === cond.getTime();
    if (typeof cond !== 'object') return value === cond;
    const ops = ['in', 'has', 'startsWith', 'contains', 'lt', 'gte', 'isSet', 'not'];
    if (Object.keys(cond).some((op) => ops.includes(op))) {
      const c = cond as AnyRow;
      if ('in' in c && !c.in.includes(value)) return false;
      if ('has' in c && !(value ?? []).includes(c.has)) return false;
      if ('startsWith' in c && !(typeof value === 'string' && value.startsWith(c.startsWith))) return false;
      if ('contains' in c && !(typeof value === 'string' && value.includes(c.contains))) return false;
      if ('lt' in c && !(value < c.lt)) return false;
      if ('gte' in c && !(value >= c.gte)) return false;
      if ('isSet' in c && (key in row) !== c.isSet) return false;
      if ('not' in c && (c.not === null ? value == null : value === c.not)) return false;
      return true;
    }
    return matches(value, cond as AnyRow);
  });
};

const ordered = (rows: AnyRow[], orderBy?: AnyRow): AnyRow[] => {
  if (!orderBy) return rows;
  const [[field, dir]] = Object.entries(orderBy);
  return [...rows].sort((a, b) => (a[field] < b[field] ? -1 : a[field] > b[field] ? 1 : 0) * (dir === 'desc' ? -1 : 1));
};

const table = (rows: () => AnyRow[]) => ({
  findMany: jest.fn(async (args: AnyRow = {}) => ordered(rows().filter((r) => matches(r, args.where)), args.orderBy).slice(0, args.take ?? Infinity)),
  findFirst: jest.fn(async (args: AnyRow = {}) => rows().find((r) => matches(r, args.where)) ?? null),
});

type Store = {
  users: AnyRow[];
  relations: AnyRow[];
  members: AnyRow[];
  communities: AnyRow[];
  participants: AnyRow[];
  conversations: AnyRow[];
  attachments: AnyRow[];
  messages: AnyRow[];
  deletions: AnyRow[];
  preferences: AnyRow[];
};

let store: Store;

const user = (id: string, extra: AnyRow = {}): AnyRow => ({
  id,
  username: `u${id.slice(-2)}`,
  displayName: `User ${id.slice(-2)}`,
  avatar: null,
  role: 'USER',
  birthDate: null,
  isActive: true,
  deletedAt: null,
  deactivatedAt: null,
  blockedUserIds: [],
  ...extra,
});

const link = (a: string, b: string, grantedByA: string, grantedByB = grantedByA): AnyRow => {
  const [low, high] = a < b ? [a, b] : [b, a];
  return {
    id: `${low}${high}`,
    userLowId: low,
    userHighId: high,
    grantedByLow: low === a ? grantedByA : grantedByB,
    grantedByHigh: low === a ? grantedByB : grantedByA,
    transitions: [],
    updatedAt: new Date('2026-01-01'),
  };
};

const message = (conversationId: string, extra: AnyRow = {}): AnyRow => ({
  conversationId,
  createdAt: new Date('2026-06-01'),
  deletedAt: null,
  isEncrypted: false,
  isViewOnce: false,
  isBlurred: false,
  effectFlags: 0,
  expiresAt: null,
  ...extra,
});

let seq = 0;
const attachment = (conversationId: string, mimeType: string, extra: AnyRow = {}, messageExtra: AnyRow = {}): AnyRow => {
  seq += 1;
  const id = `65b0000000000000000000${String(seq).padStart(2, '0')}`;
  return {
    id,
    messageId: `msg-${id}`,
    originalName: `file-${seq}`,
    mimeType,
    fileSize: 100,
    fileUrl: `https://cdn/${id}`,
    thumbnailUrl: null,
    thumbHash: null,
    duration: null,
    width: null,
    height: null,
    uploadedBy: T,
    createdAt: new Date(Date.UTC(2026, 5, 1, 0, seq)),
    isEncrypted: false,
    isViewOnce: false,
    isBlurred: false,
    effectFlags: 0,
    message: message(conversationId, messageExtra),
    ...extra,
  };
};

const participant = (userId: string, conversationId: string): AnyRow => ({
  id: `p-${userId}-${conversationId}`,
  userId,
  conversationId,
  isActive: true,
  role: 'member',
  joinedAt: new Date('2020-01-01'),
  shareLinkId: null,
  historyVisibleFrom: null,
  permissions: null,
  anonymousSession: null,
  user: { role: 'USER' },
});

const baseStore = (pairLevel: string): Store => ({
  users: [user(V), user(T), user(F1), user(F2), user(F3), user(F4), user(F5), user(ONLY_T)],
  relations: pairLevel === 'PUBLIC' ? [] : [link(V, T, pairLevel)],
  members: [],
  communities: [],
  participants: [],
  conversations: [],
  attachments: [],
  messages: [],
  deletions: [],
  preferences: [],
});

const everyMessage = () => [...store.messages, ...store.attachments.map((piece) => ({ id: piece.messageId, ...piece.message }))];

const prisma = () =>
  ({
    user: {
      ...table(() => store.users),
      findUnique: jest.fn(async (args: AnyRow) => store.users.find((u) => u.id === args.where.id) ?? null),
    },
    userRelation: {
      ...table(() => store.relations),
      findUnique: jest.fn(async (args: AnyRow) => {
        const key = args.where.userLowId_userHighId;
        return store.relations.find((r) => r.userLowId === key.userLowId && r.userHighId === key.userHighId) ?? null;
      }),
    },
    friendRequest: table(() => []),
    communityMember: {
      ...table(() => store.members),
      groupBy: jest.fn(async (args: AnyRow) => {
        const rows = store.members.filter((r) => matches(r, args.where));
        const ids = [...new Set(rows.map((r) => r.communityId))];
        return ids.map((communityId) => ({ communityId, _count: { _all: rows.filter((r) => r.communityId === communityId).length } }));
      }),
    },
    community: table(() => store.communities),
    participant: table(() => store.participants),
    conversation: table(() => store.conversations),
    conversationShareLink: table(() => []),
    messageAttachment: table(() => store.attachments),
    message: { ...table(everyMessage), aggregateRaw: jest.fn(aggregateRawIn(everyMessage, { MessageAttachment: () => store.attachments })) },
    userConversationPreferences: table(() => []),
    userMessageDeletion: table(() => store.deletions),
    userPreferences: table(() => store.preferences),
    userPreference: table(() => []),
  }) as never;

let app: FastifyInstance;

const build = async (viewer: string | null = V) => {
  app = Fastify();
  app.decorate('prisma', prisma());
  app.decorate('authenticate', async (request: AnyRow) => {
    request.authContext = viewer
      ? { isAuthenticated: true, registeredUser: { id: viewer } }
      : { isAuthenticated: false, registeredUser: null };
  });
  await getUserInCommon(app);
  await app.ready();
};

const get = async (target: string, query = '') => {
  const res = await app.inject({ method: 'GET', url: `/users/${target}/in-common${query}` });
  return { status: res.statusCode, body: res.json() as AnyRow };
};

beforeEach(() => {
  seq = 0;
  clearPrivacyPreferencesCache();
  process.env.IN_COMMON_FRIENDS_ENABLED = 'true';
});

afterEach(async () => {
  delete process.env.IN_COMMON_FRIENDS_ENABLED;
  await app?.close();
});

const LOCKED = {
  communities: { state: 'locked', circle: 'COMMUNITY' },
  friends: { state: 'locked', circle: 'FRIEND' },
  media: { state: 'locked', circle: 'ACQUAINTANCE' },
};

describe('GET /users/:id/in-common — chaque partie gardée par son cercle', () => {
  it('un inconnu sans communauté ne lit rien, aucun nombre', async () => {
    store = baseStore('PUBLIC');
    await build();
    const { status, body } = await get(T);
    expect(status).toBe(200);
    expect(body.data.parts).toEqual(LOCKED);
  });

  it('une Connaissance lit les médias, pas les amis', async () => {
    store = baseStore('ACQUAINTANCE');
    await build();
    const { body } = await get(T);
    expect(body.data.parts.media.state).toBe('open');
    expect(body.data.parts.friends).toEqual(LOCKED.friends);
  });

  it.each([
    ['bloquée par la cible', () => (store.users.find((u) => u.id === T)!.blockedUserIds = [V])],
    ['bloquée par le lecteur', () => (store.users.find((u) => u.id === V)!.blockedUserIds = [T])],
    ['désactivée', () => (store.users.find((u) => u.id === T)!.deactivatedAt = new Date())],
    ['supprimée', () => (store.users.find((u) => u.id === T)!.deletedAt = new Date())],
  ])('cible %s, sur un lien Sang : la réponse d’un inconnu', async (_label, mutate) => {
    store = baseStore('BLOOD');
    mutate();
    await build();
    expect((await get(T)).body.data.parts).toEqual(LOCKED);
  });

  it('introuvable, mal formée ou soi-même : la réponse d’un inconnu, jamais un 404', async () => {
    store = baseStore('BLOOD');
    await build();
    for (const target of [OUTSIDER, 'not-an-id', V]) {
      const { status, body } = await get(target);
      expect(status).toBe(200);
      expect(body.data.parts).toEqual(LOCKED);
    }
  });

  it('un anonyme est refusé', async () => {
    store = baseStore('BLOOD');
    await build(null);
    expect((await get(T)).status).toBe(403);
  });
});

describe('les communautés en commun', () => {
  it('seulement celles des deux, actives et non supprimées, comptées et listées', async () => {
    store = baseStore('PUBLIC');
    store.communities = [
      { id: 'c1', identifier: 'mshy_a', name: 'Alpha', avatar: null, isPrivate: true, isActive: true, deletedAt: null, createdBy: OUTSIDER },
      { id: 'c2', identifier: 'mshy_b', name: 'Bravo', avatar: null, isPrivate: false, isActive: true, deletedAt: null },
      { id: 'c3', identifier: 'mshy_c', name: 'Charlie', avatar: null, isPrivate: false, isActive: true, deletedAt: new Date() },
      { id: 'c4', identifier: 'mshy_d', name: 'Delta', avatar: null, isPrivate: false, isActive: true, deletedAt: null },
    ];
    store.members = [
      ...['c1', 'c2', 'c3'].map((communityId) => ({ userId: V, communityId })),
      ...['c1', 'c3', 'c4'].map((communityId) => ({ userId: T, communityId })),
      { userId: T, communityId: 'c2', leftAt: new Date('2026-06-02') },
    ];
    await build();
    const { body } = await get(T, '?parts=communities');
    expect(Object.keys(body.data.parts)).toEqual(['communities']);
    expect(body.data.parts.communities).toEqual({
      state: 'open',
      circle: 'COMMUNITY',
      total: 1,
      items: [{ id: 'c1', identifier: 'mshy_a', name: 'Alpha', avatar: null, isPrivate: true, memberCount: 2 }],
    });
  });

  const twoInCommon = () => {
    store = baseStore('PUBLIC');
    store.communities = [
      { id: 'c1', identifier: 'mshy_a', name: 'Alpha', avatar: 'a.png', isPrivate: true, isActive: true, deletedAt: null },
      { id: 'c2', identifier: 'mshy_b', name: 'Bravo', avatar: null, isPrivate: false, isActive: true, deletedAt: null },
    ];
    store.members = [
      ...['c1', 'c2'].flatMap((communityId) => [
        { userId: V, communityId },
        { userId: T, communityId },
      ]),
      { userId: F1, communityId: 'c1' },
      { userId: F2, communityId: 'c1' },
      { userId: F3, communityId: 'c1', leftAt: new Date('2026-06-02') },
      { userId: F4, communityId: 'c2', leftAt: new Date('2026-06-02') },
    ];
  };

  it('chaque communauté servie porte son effectif ACTIF — ni les partis, ni les retirés', async () => {
    twoInCommon();
    await build();
    const { body } = await get(T, '?parts=communities');
    expect(body.data.parts.communities.items).toEqual([
      { id: 'c1', identifier: 'mshy_a', name: 'Alpha', avatar: 'a.png', isPrivate: true, memberCount: 4 },
      { id: 'c2', identifier: 'mshy_b', name: 'Bravo', avatar: null, isPrivate: false, memberCount: 2 },
    ]);
  });

  it('l’effectif se compte en UNE lecture indexée, sur les seules communautés de la page', async () => {
    twoInCommon();
    const db = prisma() as AnyRow;
    app = Fastify();
    app.decorate('prisma', db as never);
    app.decorate('authenticate', async (request: AnyRow) => {
      request.authContext = { isAuthenticated: true, registeredUser: { id: V } };
    });
    await getUserInCommon(app);
    await app.ready();
    const res = await app.inject({ method: 'GET', url: `/users/${T}/in-common?parts=communities&listLimit=1` });
    const part = (res.json() as AnyRow).data.parts.communities;
    expect(part.total).toBe(2);
    expect(part.items).toEqual([{ id: 'c1', identifier: 'mshy_a', name: 'Alpha', avatar: 'a.png', isPrivate: true, memberCount: 4 }]);
    expect(db.communityMember.groupBy).toHaveBeenCalledTimes(1);
    expect(db.communityMember.groupBy).toHaveBeenCalledWith({
      by: ['communityId'],
      where: { communityId: { in: ['c1'] }, ...activeMembers },
      _count: { _all: true },
    });
    expect(db.community.findMany.mock.calls.every(([args]: AnyRow[]) => !('_count' in (args.select ?? {})))).toBe(true);
  });

  it('une partie verrouillée ne compte rien', async () => {
    twoInCommon();
    store.relations = [];
    store.members = store.members.filter((m) => m.userId !== V);
    const db = prisma() as AnyRow;
    app = Fastify();
    app.decorate('prisma', db as never);
    app.decorate('authenticate', async (request: AnyRow) => {
      request.authContext = { isAuthenticated: true, registeredUser: { id: V } };
    });
    await getUserInCommon(app);
    await app.ready();
    const res = await app.inject({ method: 'GET', url: `/users/${T}/in-common?parts=communities` });
    expect((res.json() as AnyRow).data.parts.communities).toEqual({ state: 'locked', circle: 'COMMUNITY' });
    expect(db.communityMember.groupBy).not.toHaveBeenCalled();
  });

  it('une communauté sans aucune ligne active comptée sert 0, jamais l’absence', async () => {
    twoInCommon();
    await build();
    (app as AnyRow).prisma.communityMember.groupBy.mockResolvedValueOnce([{ communityId: 'c2', _count: { _all: 2 } }]);
    const { body } = await get(T, '?parts=communities');
    expect(body.data.parts.communities.items.map((c: AnyRow) => c.memberCount)).toEqual([0, 2]);
  });
});

describe('les amis en commun', () => {
  const friendsStore = () => {
    store = baseStore('FRIEND');
    store.relations.push(
      link(V, F1, 'CLOSE', 'FRIEND'),
      link(T, F1, 'BLOOD'),
      link(V, F2, 'FRIEND'),
      link(T, F2, 'FRIEND'),
      link(V, F3, 'FRIEND'),
      link(T, F3, 'FRIEND'),
      link(V, F4, 'FRIEND'),
      link(T, F4, 'FRIEND'),
      link(V, F5, 'FRIEND'),
      link(T, F5, 'FRIEND'),
      link(T, ONLY_T, 'FRIEND'),
      link(V, ONLY_T, 'ACQUAINTANCE'),
    );
  };

  it('le cercle servi est celui que le LECTEUR accorde, jamais celui de la cible', async () => {
    friendsStore();
    await build();
    const { body } = await get(T, '?parts=friends');
    const items = body.data.parts.friends.items as AnyRow[];
    expect(items[0]).toEqual({ id: F1, username: 'uc1', displayName: 'User c1', avatar: null, circle: 'CLOSE' });
    expect(Object.keys(items[0]).sort()).toEqual(['avatar', 'circle', 'displayName', 'id', 'username']);
  });

  it('n’en sortent ni le bloqué, ni celui qui a bloqué la cible, ni le désactivé, ni le caché, ni l’ami d’un seul', async () => {
    friendsStore();
    store.users.find((u) => u.id === F2)!.blockedUserIds = [V];
    store.users.find((u) => u.id === F3)!.blockedUserIds = [T];
    store.users.find((u) => u.id === F4)!.deactivatedAt = new Date();
    store.preferences = [{ userId: F5, privacy: { hideProfileFromSearch: true } }];
    await build();
    const { body } = await get(T, '?parts=friends');
    expect(body.data.parts.friends.total).toBe(1);
    expect((body.data.parts.friends.items as AnyRow[]).map((f) => f.id)).toEqual([F1]);
  });

  it('un lecteur Connaissance de la cible ne lit pas ses amis', async () => {
    friendsStore();
    store.relations[0] = link(V, T, 'ACQUAINTANCE');
    await build();
    expect((await get(T, '?parts=friends')).body.data.parts).toEqual({ friends: LOCKED.friends });
  });

  it('drapeau serveur éteint par défaut : la partie ne part pas', async () => {
    friendsStore();
    delete process.env.IN_COMMON_FRIENDS_ENABLED;
    await build();
    const { body } = await get(T);
    expect(Object.keys(body.data.parts)).toEqual(['communities', 'media']);
  });
});

describe('les médias des conversations partagées', () => {
  const mediaStore = () => {
    store = baseStore('ACQUAINTANCE');
    store.conversations = [
      { id: 'k1', encryptionMode: null },
      { id: 'k2', encryptionMode: 'e2ee' },
      { id: 'k3', encryptionMode: null },
    ];
    store.participants = [
      participant(V, 'k1'),
      participant(T, 'k1'),
      participant(V, 'k2'),
      participant(T, 'k2'),
      participant(V, 'k3'),
    ];
  };

  it('compte et liste par type ; rien d’une conversation où la cible n’est pas, ni chiffrée de bout en bout', async () => {
    mediaStore();
    store.attachments = [
      attachment('k1', 'image/jpeg'),
      attachment('k1', 'image/png'),
      attachment('k1', 'video/mp4'),
      attachment('k1', 'audio/ogg'),
      attachment('k1', 'application/pdf'),
      attachment('k2', 'image/jpeg'),
      attachment('k3', 'image/jpeg'),
    ];
    await build();
    const { body } = await get(T, '?parts=media');
    const media = body.data.parts.media;
    expect(media.counts).toEqual({ image: 2, video: 1, audio: 1, file: 1, link: 0 });
    expect(media.countsCapped).toBe(false);
    expect((media.items as AnyRow[]).every((item) => item.conversationId === 'k1')).toBe(true);
    expect(media.items).toHaveLength(5);
  });

  it('chaque image porte ses variantes servies, celles que la bulle a mises en cache (#25225)', async () => {
    mediaStore();
    const variants = [
      { width: 320, height: 240, url: 'https://cdn/v/320.webp', size: 9000, format: 'webp' },
      { width: 640, height: 480, url: 'https://cdn/v/640.webp', size: 21000, format: 'webp' },
    ];
    store.attachments = [attachment('k1', 'image/jpeg', { imageVariants: variants }), attachment('k1', 'application/pdf')];
    await build();
    const items = (await get(T, '?parts=media')).body.data.parts.media.items as AnyRow[];
    expect(items.find((item) => item.kind === 'image')?.imageVariants).toEqual(variants);
    expect(items.find((item) => item.kind === 'file')?.imageVariants).toBeNull();
    const asked = (app as unknown as AnyRow).prisma.messageAttachment.findMany.mock.calls.map(([args]: AnyRow[]) => args.select ?? {});
    expect(asked.some((select: AnyRow) => select.imageVariants === true)).toBe(true);
  });

  it('une variante mal formée ne part pas : seules les variantes à largeur et adresse servies (#25225)', async () => {
    mediaStore();
    store.attachments = [
      attachment('k1', 'image/jpeg', { imageVariants: [{ width: 320, url: 'https://cdn/v/320.webp' }, { width: 'x', url: 1 }, null] }),
    ];
    await build();
    const items = (await get(T, '?parts=media')).body.data.parts.media.items as AnyRow[];
    expect(items[0]?.imageVariants).toEqual([{ width: 320, url: 'https://cdn/v/320.webp' }]);
  });

  it('un fichier scellé au repos ne sort que signé : chaque adresse pour le participant du LECTEUR (#25225)', async () => {
    mediaStore();
    process.env.ATTACHMENT_URL_SIGNING_KEY = Buffer.alloc(32, 7).toString('base64');
    store.attachments = [attachment('k1', 'image/jpeg', {
      fileUrl: '2026/12/k1/a.jpg',
      thumbnailUrl: '2026/12/k1/a_thumb.webp',
      imageVariants: [{ width: 640, url: '2026/12/k1/a_640w.webp' }],
    })];
    try {
      await build();
      const [item] = (await get(T, '?parts=media')).body.data.parts.media.items as AnyRow[];
      const addresses = [item?.fileUrl, item?.thumbnailUrl, item?.imageVariants?.[0]?.url] as string[];
      expect(addresses.every((url) => url.startsWith('/api/v1/attachments/signed/'))).toBe(true);
      expect(addresses.every((url) => url.includes(`.p-${V}-k1.`))).toBe(true);
      expect(addresses.some((url) => url.includes(`p-${T}-`))).toBe(false);
      expect(item?.fileUrl).toContain(encodeURIComponent('2026/12/k1/a.jpg'));
    } finally {
      delete process.env.ATTACHMENT_URL_SIGNING_KEY;
    }
  });

  it('sans clé de signature, les adresses partent telles qu’elles sont stockées', async () => {
    mediaStore();
    store.attachments = [attachment('k1', 'image/jpeg', { fileUrl: '2026/12/k1/a.jpg' })];
    await build();
    const [item] = (await get(T, '?parts=media')).body.data.parts.media.items as AnyRow[];
    expect(item?.fileUrl).toBe('2026/12/k1/a.jpg');
  });

  it('filtre par type et pagine', async () => {
    mediaStore();
    store.attachments = [attachment('k1', 'image/jpeg'), attachment('k1', 'image/png'), attachment('k1', 'application/zip')];
    await build();
    const first = (await get(T, '?parts=media&mediaKind=image&limit=1')).body.data.parts.media;
    expect(first.items.map((i: AnyRow) => i.kind)).toEqual(['image']);
    expect(first.pagination).toEqual({ limit: 1, hasMore: true, nextCursor: first.items[0].id });
    const second = (await get(T, `?parts=media&mediaKind=image&limit=1&cursor=${first.pagination.nextCursor}`)).body.data.parts.media;
    expect(second.items[0].id).not.toBe(first.items[0].id);
    const files = (await get(T, '?parts=media&mediaKind=file')).body.data.parts.media;
    expect(files.items.map((i: AnyRow) => i.mimeType)).toEqual(['application/zip']);
  });

  // #26473 — le curseur comparait la seule date : deux pièces nées à la même milliseconde perdaient la seconde en bas de page.
  it('deux pièces de la même milliseconde sortent toutes les deux, chacune sur sa page', async () => {
    mediaStore();
    const at = new Date(Date.UTC(2026, 5, 2));
    store.attachments = [attachment('k1', 'image/jpeg'), attachment('k1', 'image/jpeg', { createdAt: at }), attachment('k1', 'image/jpeg', { createdAt: at })];
    await build();
    const page = async (cursor?: string) =>
      (await get(T, `?parts=media&limit=1${cursor ? `&cursor=${cursor}` : ''}`)).body.data.parts.media.items[0]?.id as string;
    const first = await page();
    const second = await page(first);
    const third = await page(second);
    expect(new Set([first, second])).toEqual(new Set(store.attachments.slice(1).map((piece) => piece.id)));
    expect(third).toBe(store.attachments[0]!.id);
  });

  // #26473 — le filtre par la relation `message` joignait chaque pièce de la plateforme à son message.
  it('ne cherche jamais les pièces par la relation de leur message', async () => {
    mediaStore();
    store.attachments = [attachment('k1', 'image/jpeg'), attachment('k3', 'image/jpeg')];
    await build();
    expect((await get(T, '?parts=media')).body.data.parts.media.items).toHaveLength(1);
    const { message: messages, messageAttachment: pieces } = (app as unknown as AnyRow).prisma;
    expect(pieces.findMany.mock.calls.flatMap(([args]: AnyRow[]) => Object.keys(args.where))).toEqual(['id', 'id']);
    expect(messages.aggregateRaw.mock.calls.map(([args]: AnyRow[]) => args.pipeline[0].$match.conversationId)).toEqual([{ $in: [{ $oid: 'k1' }] }]);
  });

  it('exclut vue unique, éphémère, flouté, chiffré et l’effet posé par son seul bit — ni listés ni comptés', async () => {
    mediaStore();
    store.attachments = [
      attachment('k1', 'image/jpeg'),
      attachment('k1', 'image/jpeg', { isViewOnce: true }),
      attachment('k1', 'image/jpeg', { isBlurred: true }),
      attachment('k1', 'image/jpeg', { isEncrypted: true }),
      attachment('k1', 'image/jpeg', {}, { expiresAt: new Date('2099-01-01') }),
      attachment('k1', 'image/jpeg', {}, { isEncrypted: true }),
      attachment('k1', 'image/jpeg', {}, { isViewOnce: true }),
      attachment('k1', 'image/jpeg', { effectFlags: 0xffff }),
      attachment('k1', 'image/jpeg', {}, { deletedAt: new Date() }),
    ];
    await build();
    const media = (await get(T, '?parts=media')).body.data.parts.media;
    expect(media.items).toHaveLength(1);
    expect(media.counts.image).toBe(1);
  });

  it('un message supprimé pour moi ne sort pas', async () => {
    mediaStore();
    const hidden = attachment('k1', 'image/jpeg');
    store.attachments = [attachment('k1', 'image/jpeg'), hidden];
    store.deletions = [{ userId: V, messageId: hidden.messageId, message: { conversationId: 'k1' } }];
    await build();
    const media = (await get(T, '?parts=media')).body.data.parts.media;
    expect(media.items.map((i: AnyRow) => i.id)).not.toContain(hidden.id);
    expect(media.counts.image).toBe(1);
  });
});

describe('une conversation rendue obsolète ou supprimée pour moi ne sort pas par la fiche', () => {
  const scopeStore = () => {
    store = baseStore('ACQUAINTANCE');
    store.conversations = [
      { id: 'k1', encryptionMode: null, isActive: true },
      { id: 'k4', encryptionMode: null, isActive: false, deletedAt: new Date('2026-06-02') },
      { id: 'k5', encryptionMode: null, isActive: true },
    ];
    store.participants = [
      participant(V, 'k1'),
      participant(T, 'k1'),
      participant(V, 'k4'),
      participant(T, 'k4'),
      { ...participant(V, 'k5'), deletedForMe: new Date('2026-06-02') },
      participant(T, 'k5'),
    ];
  };

  it('ni ses pièces ni leurs nombres', async () => {
    scopeStore();
    store.attachments = [attachment('k1', 'image/jpeg'), attachment('k4', 'image/jpeg'), attachment('k5', 'video/mp4')];
    await build();
    const media = (await get(T, '?parts=media')).body.data.parts.media;
    expect(media.items.map((i: AnyRow) => i.conversationId)).toEqual(['k1']);
    expect(media.counts).toEqual({ image: 1, video: 0, audio: 0, file: 0, link: 0 });
  });

  it('ni ses liens ni leur nombre', async () => {
    scopeStore();
    const text = (id: string, conversationId: string, content: string): AnyRow => ({
      ...message(conversationId),
      id,
      content,
      messageSource: 'user',
    });
    store.messages = [
      text('65c00000000000000000aa01', 'k1', 'https://ok.example'),
      text('65c00000000000000000aa02', 'k4', 'https://obsolete.example'),
      text('65c00000000000000000aa03', 'k5', 'https://supprimee.example'),
    ];
    await build();
    const media = (await get(T, '?parts=media&mediaKind=link')).body.data.parts.media;
    expect(media.links.map((l: AnyRow) => l.domain)).toEqual(['ok.example']);
    expect(media.counts.link).toBe(1);
  });
});

describe('les liens des conversations partagées — l’onglet « Liens » de la planche', () => {
  const linkStore = () => {
    store = baseStore('ACQUAINTANCE');
    store.conversations = [
      { id: 'k1', encryptionMode: null },
      { id: 'k2', encryptionMode: 'e2ee' },
      { id: 'k3', encryptionMode: null },
    ];
    store.participants = [participant(V, 'k1'), participant(T, 'k1'), participant(V, 'k2'), participant(T, 'k2'), participant(V, 'k3')];
  };
  let mseq = 0;
  const textMessage = (conversationId: string, content: string, extra: AnyRow = {}): AnyRow => {
    mseq += 1;
    return {
      ...message(conversationId),
      id: `65c0000000000000000000${String(mseq).padStart(2, '0')}`,
      content,
      messageSource: 'user',
      createdAt: new Date(Date.UTC(2026, 5, 1, 0, mseq)),
      ...extra,
    };
  };

  it('compte et liste les liens, chacun avec son domaine — rien d’une conversation chiffrée ou où la cible n’est pas', async () => {
    linkStore();
    store.messages = [
      textMessage('k1', 'le tram https://www.carris.pt/28 et **https://meeshy.me/a**'),
      textMessage('k1', 'pas de lien ici, ni http seul'),
      textMessage('k1', 'écris à moi@exemple.fr'),
      textMessage('k2', 'secret https://chiffre.example/x'),
      textMessage('k3', 'ailleurs https://autre.example/y'),
    ];
    await build();
    const media = (await get(T, '?parts=media&mediaKind=link')).body.data.parts.media;
    expect(media.counts.link).toBe(2);
    expect(media.items).toEqual([]);
    expect(media.links.map((l: AnyRow) => [l.url, l.domain, l.conversationId])).toEqual([
      ['https://www.carris.pt/28', 'carris.pt', 'k1'],
      ['https://meeshy.me/a', 'meeshy.me', 'k1'],
    ]);
  });

  it('exclut vue unique, éphémère, flouté, chiffré, supprimé, système et l’effet posé par son seul bit', async () => {
    linkStore();
    store.messages = [
      textMessage('k1', 'ok https://ok.example'),
      textMessage('k1', 'https://vu.example', { isViewOnce: true }),
      textMessage('k1', 'https://flou.example', { isBlurred: true }),
      textMessage('k1', 'https://chiffre.example', { isEncrypted: true }),
      textMessage('k1', 'https://ephemere.example', { expiresAt: new Date('2099-01-01') }),
      textMessage('k1', 'https://efface.example', { deletedAt: new Date() }),
      textMessage('k1', 'https://systeme.example', { messageSource: 'system' }),
      textMessage('k1', 'https://effet.example', { effectFlags: 0xffff }),
    ];
    await build();
    const media = (await get(T, '?parts=media&mediaKind=link')).body.data.parts.media;
    expect(media.links.map((l: AnyRow) => l.domain)).toEqual(['ok.example']);
    expect(media.counts.link).toBe(1);
  });

  it('un message supprimé pour moi ne sort pas, et la page suit son curseur', async () => {
    linkStore();
    const hidden = textMessage('k1', 'https://cache.example');
    store.messages = [textMessage('k1', 'https://un.example'), textMessage('k1', 'https://deux.example'), hidden];
    store.deletions = [{ userId: V, messageId: hidden.id, message: { conversationId: 'k1' } }];
    await build();
    const first = (await get(T, '?parts=media&mediaKind=link&limit=1')).body.data.parts.media;
    expect(first.counts.link).toBe(2);
    expect(first.links.map((l: AnyRow) => l.domain)).toEqual(['deux.example']);
    expect(first.pagination.hasMore).toBe(true);
    const second = (await get(T, `?parts=media&mediaKind=link&limit=1&cursor=${first.pagination.nextCursor}`)).body.data.parts.media;
    expect(second.links.map((l: AnyRow) => l.domain)).toEqual(['un.example']);
  });

  it('sous Connaissance, aucun lien ni nombre', async () => {
    store = baseStore('PUBLIC');
    store.messages = [textMessage('k1', 'https://ok.example')];
    await build();
    const media = (await get(T, '?parts=media&mediaKind=link')).body.data.parts.media;
    expect(media).toEqual({ state: 'locked', circle: 'ACQUAINTANCE' });
  });
});

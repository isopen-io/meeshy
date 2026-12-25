/**
 * #23242 — chaque personne servie par `GET /conversations` porte la version de
 * son identité (étape B), et un client qui annonce `identity-ref` ne reçoit plus
 * que `{ id, identityVersion }` pour une personne dont ce qui est servi est
 * l'identité de son compte (étape C). Sans l'en-tête, la charge est STRICTEMENT
 * celle d'avant, version additive mise à part. Mesuré sur le corps SÉRIALISÉ par
 * le schéma réel de la route.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import Fastify from 'fastify';
import { identityVersion } from '@meeshy/shared/utils/person-identity';
import { servingRowRelations } from '../../helpers/row-relations-double';

const CONV_ID = '507f1f77bcf86cd799439c11';
const VIEWER_ID = '507f1f77bcf86cd799439c22';
const PEER_ID = '507f1f77bcf86cd799439c33';
const VIEWER_PARTICIPANT_ID = '507f1f77bcf86cd799439c44';
const PEER_PARTICIPANT_ID = '507f1f77bcf86cd799439c55';
const MESSAGE_ID = '507f1f77bcf86cd799439c66';
const RING_COLUMN = 'contours-essentiels/filet';
const RING = { pack: 'contours-essentiels', item: 'filet', origin: 'builtin', contract: null };
const PEER_AVATAR = 'https://cdn.meeshy.me/avatars/507f1f77bcf86cd799439c33/a.webp';

jest.mock('../../../services/messaging/messageRequests', () => ({
  ...jest.requireActual<object>('../../../services/messaging/messageRequests'),
  decideOpenings: jest.fn(async () => new Map()),
  decideDirectOpening: jest.fn(async () => ({ kind: 'direct' })),
}));

jest.mock('../../../services/PresenceVisibilityService', () => ({
  getPresenceVisibilityService: () => ({
    resolveForTargets: async (_viewer: unknown, ids: readonly string[]) =>
      new Map(ids.map((id) => [id, { showOnline: true, showLastSeenTimestamp: true }])),
    resolveForTarget: async () => ({ showOnline: true, showLastSeenTimestamp: true }),
    acceptedFriendIds: async () => new Set([PEER_ID]),
  }),
}));

jest.mock('../../../utils/conversation-id-cache', () => ({
  resolveConversationId: async () => CONV_ID,
  invalidateConversationIdCache: () => undefined,
}));

jest.mock('../../../routes/conversations/utils/access-control', () =>
  (jest.requireActual('../../helpers/acces-conversation-double') as any).doubleAccesConversation(
    jest.requireActual('../../../routes/conversations/utils/access-control') as Record<string, unknown>,
    async () => true,
  ));

jest.mock('../../../services/MessageReadStatusService', () => ({
  MessageReadStatusService: class {
    getUnreadCountsForUser() { return Promise.resolve(new Map()); }
    getUnreadCount() { return Promise.resolve(0); }
  },
}));

import { registerConversationListRoute } from '../../../routes/conversations/core-list';
import { conversationListWithEngagementResponseSchema } from '../../../routes/conversations/engagement';
import { accountIdentityVersion, servedPerson } from '../../../services/appearance/authorProfileDecor';
import { IDENTITY_LOOKUP_BUDGET } from '../../../utils/identity-lookup-budget';

const at = new Date('2026-12-01T10:00:00.000Z');

type Account = { id: string; username: string; displayName: string | null; avatar: string | null; equippedAvatarRing: string | null };
const viewer: Account = { id: VIEWER_ID, username: 'alice', displayName: 'Alice', avatar: null, equippedAvatarRing: null };
const peer: Account = { id: PEER_ID, username: 'bob', displayName: 'Bob B.', avatar: PEER_AVATAR, equippedAvatarRing: RING_COLUMN };
const peerVersion = identityVersion({ username: 'bob', displayName: 'Bob B.', avatar: PEER_AVATAR, profileDecor: { avatarRing: RING } });

type Handler = (request: unknown, reply: unknown) => Promise<unknown>;

const participantRow = (id: string, account: Account, local: { displayName?: string | null; avatar?: string | null } = {}) => ({
  id, userId: account.id, conversationId: CONV_ID, type: 'user',
  displayName: 'displayName' in local ? local.displayName : account.displayName,
  avatar: 'avatar' in local ? local.avatar : account.avatar,
  role: 'member', language: 'fr', nickname: null, joinedAt: at, isActive: true, isOnline: false, lastActiveAt: at,
  user: { ...account, firstName: null, lastName: null, banner: null, isOnline: true, lastActiveAt: at, isActive: true },
});

const handlerBody = async (options: { headers?: Record<string, string>; peerLocal?: { displayName?: string | null; avatar?: string | null }; peerBlocksViewer?: boolean; redis?: unknown } = {}) => {
  const routes = new Map<string, Handler>();
  const on = (method: string) => (path: string, _options: unknown, handler: Handler) => {
    routes.set(`${method} ${path}`, handler);
  };
  const fastify = {
    get: on('GET'), post: on('POST'), put: on('PUT'), patch: on('PATCH'), delete: on('DELETE'),
    notificationService: null, mentionService: null, presenceChecker: undefined,
    redis: options.redis,
  };
  const peerRow = participantRow(PEER_PARTICIPANT_ID, peer, options.peerLocal);
  const row = {
    id: CONV_ID, title: null, type: 'direct', identifier: 'conv-23242', isActive: true,
    createdAt: at, updatedAt: at, lastMessageAt: at, banner: null, avatar: null, communityId: null,
    isAnnouncementChannel: false, _count: { participants: 2 }, userPreferences: [],
    participants: [participantRow(VIEWER_PARTICIPANT_ID, viewer), peerRow],
    messages: [{
      id: MESSAGE_ID, content: 'Salut', messageType: 'text', createdAt: at, senderId: PEER_PARTICIPANT_ID,
      originalLanguage: 'fr', translations: null, attachments: [],
      sender: { id: PEER_PARTICIPANT_ID, userId: PEER_ID, displayName: peerRow.displayName, avatar: peerRow.avatar, type: 'user', user: { ...peer } },
    }],
  };
  const prisma: any = {
    conversation: { findMany: jest.fn<any>().mockResolvedValue([row]), count: jest.fn<any>().mockResolvedValue(1) },
    participant: { findMany: jest.fn<any>().mockResolvedValue([]) },
    conversationReadCursor: { findMany: jest.fn<any>().mockResolvedValue([]) },
    message: { findFirst: jest.fn<any>().mockResolvedValue(null), findMany: jest.fn<any>().mockResolvedValue([]), count: jest.fn<any>().mockResolvedValue(0) },
    messageViewOnceConsumption: { findMany: jest.fn<any>().mockResolvedValue([]) },
    // Évalue la requête POSITIVE du blocage (`blockedUserIds: { has: lecteur }`) : un double qui ne la lit pas
    // laisserait vert un site qui ne sait pas nommer le bloqueur.
    user: {
      findMany: jest.fn<any>().mockImplementation(async (args: any) => {
        const where = args?.where ?? {};
        const asksBlockers = where.blockedUserIds?.has === VIEWER_ID && (where.id?.in ?? []).includes(PEER_ID);
        return asksBlockers && options.peerBlocksViewer ? [{ id: PEER_ID }] : [];
      }),
      findUnique: jest.fn<any>().mockResolvedValue(null),
    },
    agentConversationSummary: { findUnique: jest.fn<any>().mockResolvedValue(null) },
    agentUserRole: { findMany: jest.fn<any>().mockResolvedValue([]) },
    agentAnalysisSnapshot: { findMany: jest.fn<any>().mockResolvedValue([]) },
    $transaction: jest.fn((ops: any) => Promise.all(ops)),
  };
  registerConversationListRoute(fastify as never, servingRowRelations(prisma), jest.fn());
  const headers: Record<string, string> = {};
  const reply: any = { body: undefined, statusCode: 200 };
  reply.status = (code: number) => { reply.statusCode = code; return reply; };
  reply.code = reply.status;
  reply.header = (name: string, value: string) => { headers[name.toLowerCase()] = value; return reply; };
  reply.getHeader = (name: string) => headers[name.toLowerCase()];
  reply.send = (body: unknown) => { reply.body = body; return reply; };
  await routes.get('GET /conversations')!({
    authContext: {
      type: 'user', isAuthenticated: true, isAnonymous: false, userId: VIEWER_ID,
      registeredUser: { id: VIEWER_ID, role: 'USER' }, sessionToken: null,
    },
    params: {}, query: {}, body: {}, headers: options.headers ?? {}, ip: '203.0.113.7',
  }, reply);
  expect(reply.statusCode).toBe(200);
  return { body: reply.body, headers };
};

const onWire = async (body: unknown) => {
  const app = Fastify({ logger: false });
  app.get('/conversations', { schema: { response: { 200: conversationListWithEngagementResponseSchema } } }, async () => body);
  await app.ready();
  const res = await app.inject({ method: 'GET', url: '/conversations' });
  await app.close();
  return { json: res.json(), bytes: Buffer.byteLength(res.body) };
};

const served = async (options: Parameters<typeof handlerBody>[0] = {}) => {
  const { body, headers } = await handlerBody(options);
  const wire = await onWire(body);
  const conversation = wire.json.data[0];
  return {
    conversation,
    peer: conversation.participants.find((p: any) => p.userId === PEER_ID),
    sender: conversation.lastMessage.sender,
    headers,
    bytes: wire.bytes,
  };
};

const REF = { 'x-meeshy-capabilities': 'live-receipts, identity-ref' };

describe('#23242 étape B — la version d’identité voyage avec chaque personne servie', () => {
  it('servedPerson pose la version de l’identité du compte, contour compris', () => {
    expect(servedPerson(peer)).toMatchObject({ identityVersion: peerVersion, profileDecor: { avatarRing: RING } });
  });

  it('une identité partielle (sans avatar ou sans contour sélectionné) ne reçoit aucune version', () => {
    expect(servedPerson({ id: PEER_ID, username: 'bob', displayName: 'Bob B.', equippedAvatarRing: null })).not.toHaveProperty('identityVersion');
    expect(accountIdentityVersion({ username: 'bob', displayName: 'Bob B.', avatar: PEER_AVATAR })).toEqual({});
    expect(accountIdentityVersion(null)).toEqual({});
  });

  it('GET /conversations : le compte de chaque participant et l’auteur du dernier message portent la version', async () => {
    const { peer: servedPeer, sender } = await served();
    expect(servedPeer.user.identityVersion).toBe(peerVersion);
    expect(sender.identityVersion).toBe(peerVersion);
  });

  it('sans l’en-tête, la personne reste ENTIÈRE et rien ne réduit la charge', async () => {
    const { peer: servedPeer, sender, headers } = await served();
    expect(servedPeer).toMatchObject({ displayName: 'Bob B.', avatar: PEER_AVATAR, profileDecor: { avatarRing: RING } });
    expect(servedPeer.user).toMatchObject({ username: 'bob', displayName: 'Bob B.', avatar: PEER_AVATAR });
    expect(sender).toMatchObject({ username: 'bob', displayName: 'Bob B.', avatar: PEER_AVATAR, profileDecor: { avatarRing: RING } });
    expect(headers['vary'].toLowerCase()).toContain('x-meeshy-capabilities');
  });
});

describe('#23242 étape C — un client qui annonce identity-ref ne reçoit que l’identifiant et la version', () => {
  it('le compte du participant et l’auteur se réduisent ; présence, rôle et identifiants restent', async () => {
    const { peer: servedPeer, sender } = await served({ headers: REF });
    expect(servedPeer.user).toEqual({ id: PEER_ID, firstName: null, lastName: null, banner: null, isOnline: true, lastActiveAt: at.toISOString(), identityVersion: peerVersion });
    expect(servedPeer).not.toHaveProperty('displayName');
    expect(servedPeer).not.toHaveProperty('avatar');
    expect(servedPeer).not.toHaveProperty('profileDecor');
    expect(servedPeer).toMatchObject({ id: PEER_PARTICIPANT_ID, userId: PEER_ID, role: 'member', isOnline: true });
    expect(sender).not.toHaveProperty('username');
    expect(sender).not.toHaveProperty('displayName');
    expect(sender).not.toHaveProperty('avatar');
    expect(sender).not.toHaveProperty('profileDecor');
    expect(sender).toMatchObject({ id: PEER_PARTICIPANT_ID, userId: PEER_ID, identityVersion: peerVersion });
  });

  it('un nom ou un avatar LOCAL au participant n’est jamais retiré : il ne se retrouve pas dans l’identité du compte', async () => {
    const { peer: servedPeer, sender } = await served({ headers: REF, peerLocal: { displayName: 'Bobby', avatar: 'https://cdn.meeshy.me/local.webp' } });
    expect(servedPeer).toMatchObject({ displayName: 'Bobby', avatar: 'https://cdn.meeshy.me/local.webp' });
    expect(sender).toMatchObject({ displayName: 'Bobby', avatar: 'https://cdn.meeshy.me/local.webp', username: 'bob' });
  });

  // Audit #23242, constat 1 : la route d'identités tait une personne qui a bloqué le lecteur ; la réduire ici
  // lui retirerait pour toujours ce que la liste lui servait déjà.
  it('une personne qui a BLOQUÉ le lecteur part entière : son identité ne se retrouverait pas par la route par lot', async () => {
    const { peer: servedPeer, sender } = await served({ headers: REF, peerBlocksViewer: true });
    expect(servedPeer.user).toMatchObject({ username: 'bob', displayName: peer.displayName, avatar: peer.avatar });
    expect(sender).toMatchObject({ username: 'bob', displayName: peer.displayName, avatar: peer.avatar });
  });

  it('la charge réduite est plus légère que la charge entière', async () => {
    const full = await served();
    const reduced = await served({ headers: REF });
    expect(reduced.bytes).toBeLessThan(full.bytes);
  });
});

// #23289 — un lecteur dont le budget de `GET /users/identities` est épuisé ne pourrait plus résoudre une personne
// réduite : sans nom ni avatar jusqu'à la fin de la fenêtre. La liste la lui sert alors ENTIÈRE.
describe('#23289 — budget d’identités épuisé ⇒ la ligne de liste part entière', () => {
  const expectWhole = (servedPeer: any, sender: any) => {
    expect(servedPeer).toMatchObject({ displayName: 'Bob B.', avatar: PEER_AVATAR, profileDecor: { avatarRing: RING } });
    expect(servedPeer.user).toMatchObject({ username: 'bob', displayName: 'Bob B.', avatar: PEER_AVATAR });
    expect(sender).toMatchObject({ username: 'bob', displayName: 'Bob B.', avatar: PEER_AVATAR });
  };

  it('budget épuisé (le reste lu dans Redis vaut 0) : la personne est servie ENTIÈRE', async () => {
    const redis = { eval: jest.fn(async () => 0) };
    const { peer: servedPeer, sender } = await served({ headers: REF, redis });
    expectWhole(servedPeer, sender);
    expect(redis.eval).toHaveBeenCalledTimes(1);
  });

  it('budget presque épuisé (moins que la page plus une réserve) : entière aussi', async () => {
    const { peer: servedPeer, sender } = await served({ headers: REF, redis: { eval: jest.fn(async () => 50) } });
    expectWhole(servedPeer, sender);
  });

  it('budget large : la personne reste réduite', async () => {
    const { peer: servedPeer } = await served({ headers: REF, redis: { eval: jest.fn(async () => 4_000) } });
    expect(servedPeer.user).not.toHaveProperty('username');
  });

  // La page porte UNE personne (le pair ; le lecteur n'a pas de version) : la bordure est 1 + la réserve de 300.
  it('bordure : le reste doit couvrir les personnes de la page PLUS la réserve', async () => {
    const reserve = IDENTITY_LOOKUP_BUDGET.listReserve;
    const people = 2;
    const at = (left: number) => served({ headers: REF, redis: { eval: jest.fn(async () => left) } });
    expect((await at(reserve + people - 1)).peer.user).toHaveProperty('username');
    expect((await at(reserve + people)).peer.user).not.toHaveProperty('username');
  });

  it('le reste se lit sur les DEUX portées : le compte du lecteur et son adresse', async () => {
    const redis = { eval: jest.fn(async (..._args: unknown[]) => 4_000) };
    await served({ headers: REF, redis });
    const args = redis.eval.mock.calls[0].map(String);
    expect(args).toEqual(expect.arrayContaining([`identities:distinct:d:${VIEWER_ID}`, 'identities:distinct:ip:203.0.113.7']));
  });

  it('Redis muet : rien n’est réduit (la réduction ne perd jamais rien) et la liste répond', async () => {
    const redis = { eval: jest.fn(async () => { throw new Error('Connection is closed.'); }) };
    const { peer: servedPeer, sender } = await served({ headers: REF, redis });
    expectWhole(servedPeer, sender);
  });

  it('sans la capacité, le budget n’est pas lu', async () => {
    const redis = { eval: jest.fn(async () => 0) };
    await served({ redis });
    expect(redis.eval).not.toHaveBeenCalled();
  });
});

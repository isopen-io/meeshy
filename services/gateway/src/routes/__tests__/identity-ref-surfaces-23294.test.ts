/**
 * #23294 — les messages, le fil et les commentaires servent une personne connue
 * réduite à son identifiant et à sa version, surface par surface.
 *
 * `GET /conversations` réduisait seul (#23242). Une page de 50 messages répétait
 * l'expéditeur 50 fois. Chaque surface a SA capacité (`identity-ref-messages`,
 * `identity-ref-feed`, `identity-ref-comments`) : un client ne l'annonce qu'une
 * fois les décodeurs de cette surface capables d'hydrater, et `identity-ref` seul
 * ne réduit rien de neuf (rétrocompatibilité, #9223).
 *
 * Les exceptions sont celles de la liste : identité servie différente de celle
 * du compte (nom local), personne qui a bloqué le lecteur, budget d'identités
 * trop bas ou illisible, lecteur sans compte. Sans la capacité, la charge est
 * inchangée, octet pour octet.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { identityVersion } from '@meeshy/shared/utils/person-identity';
import { messageSchema } from '@meeshy/shared/types/api-schemas';

import { sendSurfaceSuccess, servedPeopleForSurface } from '../identity-ref-surfaces';
import { admitIdentityLookup, IDENTITY_LOOKUP_BUDGET } from '../../utils/identity-lookup-budget';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sendSuccess } from '../../utils/response';

const VIEWER = '64c000000000000000000001';
const ALICE = '64c0000000000000000000a1';
const BOB = '64c0000000000000000000b2';
const BLOCKER = '64c0000000000000000000c3';

const person = (id: string, name: string) => {
  const identity = { username: name.toLowerCase(), displayName: name, avatar: `https://cdn.example/${name}.jpg` };
  return { id, ...identity, identityVersion: identityVersion(identity) };
};

/** L'expéditeur d'un message tel que `messages-list-query.ts` le compose : identifiant de PARTICIPANT, compte en `userId`. */
const sender = (participantId: string, userId: string, name: string) => {
  const { id: _id, ...rest } = person(userId, name);
  return { id: participantId, userId, type: 'user', isOnline: false, ...rest };
};

const messagesPage = () => [
  { id: 'm1', content: 'salut', sender: sender('p-alice', ALICE, 'Alice') },
  { id: 'm2', content: 'ça va', sender: sender('p-bob', BOB, 'Bob') },
  { id: 'm3', content: 'oui', sender: sender('p-alice', ALICE, 'Alice') },
  { id: 'm4', content: 'bloqué', sender: sender('p-blocker', BLOCKER, 'Blocker') },
  // Nom LOCAL de participant : ce qui est servi n'est plus l'identité du compte.
  { id: 'm5', content: 'surnom', sender: { ...sender('p-bob', BOB, 'Bob'), displayName: 'Bobby (surnom)' } },
  { id: 'm6', content: 'anonyme', sender: { id: 'p-anon', type: 'anonymous', username: 'ano_x', displayName: 'Invité', avatar: null } },
];

const feedPage = () => [
  {
    id: 'post1',
    author: { ...person(ALICE, 'Alice'), banner: null },
    comments: [{ id: 'c1', content: 'bravo', author: person(BOB, 'Bob') }],
    repostOf: { id: 'post0', author: person(BOB, 'Bob') },
  },
];

const prismaDouble = () => ({
  user: {
    findMany: jest.fn(async (args: { where: { id?: { in?: string[] }; blockedUserIds?: unknown } }) =>
      args.where.blockedUserIds ? (args.where.id?.in ?? []).filter((id) => id === BLOCKER).map((id) => ({ id })) : []),
  },
});

const fastifyDouble = (redis?: { eval: (...args: unknown[]) => Promise<unknown> }) =>
  ({ prisma: prismaDouble(), redis, log: { warn: jest.fn(), error: jest.fn(), info: jest.fn() }, server: {} }) as unknown as FastifyInstance;

const requestFor = (capabilities: string | undefined, viewer: string | null = VIEWER) =>
  ({
    headers: capabilities ? { 'x-meeshy-capabilities': capabilities } : {},
    ip: '127.0.0.1',
    authContext: viewer
      ? { isAuthenticated: true, isAnonymous: false, type: 'user', userId: viewer, registeredUser: { id: viewer } }
      : { isAuthenticated: false, isAnonymous: true, type: 'anonymous', userId: 'anonymous' },
  }) as unknown as FastifyRequest;

const replyDouble = () => {
  const headers: Record<string, string> = {};
  return {
    headers,
    reply: { header: (name: string, value: string) => { headers[name.toLowerCase()] = value; }, getHeader: (name: string) => headers[name.toLowerCase()] } as unknown as FastifyReply,
  };
};

const IDENTITY_KEYS = ['username', 'displayName', 'avatar', 'profileDecor'];

describe('servedPeopleForSurface — les messages (#23294)', () => {
  it('sans capacité, la page est rendue telle quelle', async () => {
    const page = messagesPage();
    const { reply } = replyDouble();
    const served = await servedPeopleForSurface(fastifyDouble(), requestFor(undefined), reply, 'messages', page);
    expect(served).toEqual(messagesPage());
  });

  it('`identity-ref` seul (la liste) ne réduit pas les messages', async () => {
    const { reply } = replyDouble();
    const served = await servedPeopleForSurface(fastifyDouble(), requestFor('identity-ref'), reply, 'messages', messagesPage());
    expect(served).toEqual(messagesPage());
  });

  it('avec `identity-ref-messages`, un expéditeur connu part réduit à son identifiant, son compte et sa version', async () => {
    const { reply, headers } = replyDouble();
    const served = (await servedPeopleForSurface(fastifyDouble(), requestFor('identity-ref-messages'), reply, 'messages', messagesPage())) as ReturnType<typeof messagesPage>;

    const alice = served[0]!.sender as Record<string, unknown>;
    expect(alice).toEqual({ id: 'p-alice', userId: ALICE, type: 'user', isOnline: false, identityVersion: person(ALICE, 'Alice').identityVersion });
    expect(Object.keys(served[1]!.sender as object)).not.toEqual(expect.arrayContaining(['username']));
    expect(headers['vary']?.toLowerCase()).toContain('x-meeshy-capabilities');
  });

  it('les exceptions de la liste : un bloqueur, un nom local et un anonyme partent entiers', async () => {
    const { reply } = replyDouble();
    const served = (await servedPeopleForSurface(fastifyDouble(), requestFor('identity-ref-messages'), reply, 'messages', messagesPage())) as ReturnType<typeof messagesPage>;
    const original = messagesPage();

    expect(served[3]!.sender).toEqual(original[3]!.sender);
    expect(served[4]!.sender).toEqual(original[4]!.sender);
    expect(served[5]!.sender).toEqual(original[5]!.sender);
  });

  it('un budget d’identités trop bas pour résoudre la page : rien n’est réduit', async () => {
    const fastify = fastifyDouble();
    const spent = Array.from({ length: IDENTITY_LOOKUP_BUDGET.distinctPerDay - IDENTITY_LOOKUP_BUDGET.listReserve }, (_, i) => `64d${i.toString(16).padStart(21, '0')}`);
    expect((await admitIdentityLookup(fastify, { viewerId: VIEWER, ip: '127.0.0.1' }, spent)).allowed).toBe(true);
    const { reply } = replyDouble();

    const served = await servedPeopleForSurface(fastify, requestFor('identity-ref-messages'), reply, 'messages', messagesPage());

    expect(served).toEqual(messagesPage());
  });

  it('Redis muet : rien n’est réduit', async () => {
    const { reply } = replyDouble();
    const served = await servedPeopleForSurface(fastifyDouble({ eval: async () => { throw new Error('ECONNREFUSED'); } }), requestFor('identity-ref-messages'), reply, 'messages', messagesPage());
    expect(served).toEqual(messagesPage());
  });

  it('un lecteur sans compte ne peut rien résoudre : rien n’est réduit', async () => {
    const { reply } = replyDouble();
    const served = await servedPeopleForSurface(fastifyDouble(), requestFor('identity-ref-messages', null), reply, 'messages', messagesPage());
    expect(served).toEqual(messagesPage());
  });

  it('le sérialiseur des messages laisse passer l’expéditeur réduit, sans rien y réinventer', async () => {
    const { reply } = replyDouble();
    const served = (await servedPeopleForSurface(fastifyDouble(), requestFor('identity-ref-messages'), reply, 'messages', messagesPage())) as ReturnType<typeof messagesPage>;
    const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.get('/m', { schema: { response: { 200: { type: 'object', properties: { data: { type: 'array', items: messageSchema } } } } } }, async () => ({ data: served }));
    const body = (await app.inject({ method: 'GET', url: '/m' })).json() as { data: Array<{ sender: Record<string, unknown> }> };

    expect(body.data[0]!.sender).toEqual({ id: 'p-alice', userId: ALICE, type: 'user', isOnline: false, identityVersion: person(ALICE, 'Alice').identityVersion });
    expect(body.data[3]!.sender).toMatchObject({ username: 'blocker', displayName: 'Blocker' });
    await app.close();
  });
});

describe('sendSurfaceSuccess — le fil et les commentaires (#23294)', () => {
  const mount = async () => {
    const app = Fastify({ logger: false });
    app.decorate('prisma', prismaDouble() as never);
    app.decorate('redis', undefined as never);
    app.addHook('onRequest', async (request) => {
      (request as unknown as { authContext: unknown }).authContext = requestFor(undefined).authContext;
    });
    await app.register(async (posts: FastifyInstance) => {
      posts.get('/posts/feed', async (request, reply) => sendSurfaceSuccess(posts, request, reply, 'feed', feedPage(), { pagination: { limit: 20, hasMore: false, nextCursor: null } }));
      posts.get('/posts/:postId/comments', async (request, reply) => sendSurfaceSuccess(posts, request, reply, 'comments', feedPage()[0]!.comments));
      posts.get('/posts/:postId', async (_request, reply) => sendSuccess(reply, feedPage()[0]));
    }, { prefix: '/api/v1' });
    await app.ready();
    return app;
  };

  const authorKeys = (body: { data: unknown }) => Object.keys((body.data as Array<{ author: object }>)[0]!.author);

  it('sans capacité, le fil sort tel quel', async () => {
    const app = await mount();
    const res = await app.inject({ method: 'GET', url: '/api/v1/posts/feed' });
    expect(res.json()).toEqual({ success: true, data: JSON.parse(JSON.stringify(feedPage())), pagination: { limit: 20, hasMore: false, nextCursor: null } });
    await app.close();
  });

  it('`identity-ref-feed` réduit l’auteur du post, de son repost et de ses commentaires en aperçu', async () => {
    const app = await mount();
    const res = await app.inject({ method: 'GET', url: '/api/v1/posts/feed', headers: { 'x-meeshy-capabilities': 'identity-ref-feed' } });
    const post = (res.json() as { data: Array<Record<string, any>> }).data[0]!;

    expect(post.author).toEqual({ id: ALICE, banner: null, identityVersion: person(ALICE, 'Alice').identityVersion });
    expect(post.repostOf.author).toEqual({ id: BOB, identityVersion: person(BOB, 'Bob').identityVersion });
    expect(post.comments[0].author).toEqual({ id: BOB, identityVersion: person(BOB, 'Bob').identityVersion });
    expect(String(res.headers['vary']).toLowerCase()).toContain('x-meeshy-capabilities');
    await app.close();
  });

  it('`identity-ref-feed` ne réduit pas les commentaires ; `identity-ref-comments` les réduit', async () => {
    const app = await mount();
    const feedOnly = await app.inject({ method: 'GET', url: '/api/v1/posts/p1/comments', headers: { 'x-meeshy-capabilities': 'identity-ref-feed' } });
    const comments = await app.inject({ method: 'GET', url: '/api/v1/posts/p1/comments', headers: { 'x-meeshy-capabilities': 'identity-ref-comments' } });

    expect(authorKeys(feedOnly.json())).toEqual(expect.arrayContaining(IDENTITY_KEYS.slice(0, 3)));
    expect(authorKeys(comments.json()).sort()).toEqual(['id', 'identityVersion']);
    await app.close();
  });
});

/**
 * Le câblage des routes réelles. Une source plutôt qu'un montage : chaque route du fil tire six services ; ce témoin
 * rougit si une adresse de la table de `identity-ref-surfaces.ts` revient à `sendSuccess`, il ne prouve pas la charge
 * (les témoins ci-dessus la prouvent sur la fonction partagée).
 */
describe('les surfaces réelles passent par la réduction (#23294)', () => {
  const source = (file: string) => readFileSync(join(__dirname, '..', file), 'utf8');
  const count = (text: string, needle: string) => text.split(needle).length - 1;

  it.each([
    ['posts/feed.ts', 'feed', 13],
    ['posts/hashtag.ts', 'feed', 1],
    ['posts/nearby.ts', 'feed', 1],
    ['posts/sounds.ts', 'feed', 1],
    ['posts/comments.ts', 'comments', 2],
  ])('%s envoie ses listes par sendSurfaceSuccess(…, %s) ou par sendListingPage, qui réduit aussi', (file, surface, expected) => {
    const text = source(file);
    const sites = count(text, `sendSurfaceSuccess(fastify, request, reply, '${surface}'`) + count(text, 'sendListingPage({ fastify, request, reply,');
    expect(sites).toBe(expected);
  });

  it('la page de listing réduit AVANT son ETag', () => {
    const text = source('posts/listing-response.ts');
    const reduced = text.indexOf("servedPeopleForSurface(fastify, request, reply, 'feed',");
    expect(reduced).toBeGreaterThan(0);
    expect(reduced).toBeLessThan(text.indexOf('sendWithETag(request, reply, { data,'));
  });

  it('la fenêtre de messages réduit AVANT son ETag', () => {
    const text = source('conversations/messages-list.ts');
    const reduced = text.indexOf("servedPeopleForSurface(fastify, request, reply, 'messages', mappedMessages)");
    expect(reduced).toBeGreaterThan(0);
    expect(reduced).toBeLessThan(text.indexOf('revalidateMessageWindow(request, reply, responsePayload)'));
  });
});

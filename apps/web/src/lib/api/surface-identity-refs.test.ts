import { describe, expect, test } from 'bun:test';
import * as conversationsEndpoints from '@meeshy/shared/api/endpoints/conversations';
import * as postsEndpoints from '@meeshy/shared/api/endpoints/posts';
import * as socialEndpoints from '@meeshy/shared/api/endpoints/social';
import * as usersEndpoints from '@meeshy/shared/api/endpoints/users';
import { IDENTITY_REF_SURFACE_CAPABILITIES, identityVersion } from '@meeshy/shared/utils/person-identity';

import type { IdentityRefPort } from '@/lib/people/identity-ref-read';
import { observedPeople } from '@/lib/people/identity-refs';
import { createKnownPeopleStore } from '@/lib/people/known-people-store';
import { pathOf, routedTransport } from '@/test-support/routed-transport';

import { CAPABILITIES_HEADER } from './capabilities';
import { loadRepliesPage } from './comment-replies';
import { loadFeedPage } from './feed';
import type { ApiResult, HttpRequest, HttpTransport } from './http';
import { loadMessages } from './messages';
import { createIdentityResolver, loadPersonIdentities } from './person-identities';
import { loadCommentsPage } from './publication-comments';
import { SURFACE_CAPABILITIES } from './surface-identity-refs';

/** MESSAGES, FIL ET COMMENTAIRES SOUS `identity-ref` (#26651) — ce que la page rend, et combien de lectures elle coûte. */
const BOB = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const identity = { username: 'bob', displayName: 'Bob', avatar: 'bob.png' };
const version = identityVersion(identity);
const bob = { id: BOB, ...identity, identityVersion: version };
const PARTICIPANT = 'participant-de-bob';

const tokensOf = (req: HttpRequest): readonly string[] => (req.headers?.[CAPABILITIES_HEADER] ?? '').split(',').filter((token) => token !== '');

type Gateway = { readonly old?: boolean; readonly silent?: boolean };

const served = ({ old = false, silent = false }: Gateway) => (req: HttpRequest): ApiResult<unknown> | undefined => {
  const reduced = (token: string): boolean => !old && tokensOf(req).includes(token);
  const author = (token: string) => (reduced(token) ? { id: BOB, identityVersion: version } : bob);
  const sender = (token: string) => (reduced(token) ? { id: PARTICIPANT, userId: BOB, identityVersion: version } : { ...bob, id: PARTICIPANT, userId: BOB });
  const path = pathOf(req);
  if (path === usersEndpoints.identities) return { ok: true, data: { people: silent ? [] : [bob] } };
  if (path === conversationsEndpoints.byIdMessages('c1')) {
    const token = 'identity-ref-messages';
    return { ok: true, data: [{ id: 'm1', content: 'oui', createdAt: '2026-12-28T10:00:00.000Z', sender: sender(token), replyTo: { id: 'm0', content: 'viens ?', sender: sender(token) } }] };
  }
  if (path === socialEndpoints.posts) return { ok: true, data: [{ id: 'p1', author: author('identity-ref-feed'), comments: [{ id: 'k0', author: author('identity-ref-feed') }] }] };
  if (path === postsEndpoints.byPostIdComments('p1') || path === postsEndpoints.byPostIdCommentsByCommentIdReplies('p1', 'k1')) return { ok: true, data: [{ id: 'k2', content: 'bravo', author: author('identity-ref-comments') }] };
  return undefined;
};

const portOn = (transport: HttpTransport, restored?: () => Promise<void>): IdentityRefPort => {
  const store = createKnownPeopleStore();
  return { enabled: true, store, resolver: createIdentityResolver({ store, load: (ids) => loadPersonIdentities(transport, ids) }), ...(restored === undefined ? {} : { restored }) };
};

type Deps = { readonly source: 'gateway'; readonly transport: HttpTransport; readonly identityRefs?: IdentityRefPort };

const surfaces = [
  {
    name: 'les messages',
    token: 'identity-ref-messages',
    path: conversationsEndpoints.byIdMessages('c1'),
    read: async (deps: Deps) => {
      const page = await loadMessages({ ...deps, conversationId: 'c1' });
      const message = page.ok ? (page.data.messages[0] as unknown as { sender: object; replyTo: { sender: object } }) : undefined;
      return [message?.sender, message?.replyTo.sender];
    },
  },
  {
    name: 'le fil',
    token: 'identity-ref-feed',
    path: socialEndpoints.posts,
    read: async (deps: Deps) => {
      const page = await loadFeedPage(deps);
      const post = page.ok ? (page.data.posts[0] as unknown as { author: object; comments: { author: object }[] }) : undefined;
      return [post?.author, post?.comments[0]?.author];
    },
  },
  {
    name: 'les commentaires',
    token: 'identity-ref-comments',
    path: postsEndpoints.byPostIdComments('p1'),
    read: async (deps: Deps) => {
      const page = await loadCommentsPage({ ...deps, postId: 'p1' });
      return [page.ok ? page.data.comments[0]?.author : undefined];
    },
  },
  {
    name: 'les réponses',
    token: 'identity-ref-comments',
    path: postsEndpoints.byPostIdCommentsByCommentIdReplies('p1', 'k1'),
    read: async (deps: Deps) => {
      const page = await loadRepliesPage({ ...deps, postId: 'p1', parentId: 'k1' });
      return [page.ok ? page.data.comments[0]?.author : undefined];
    },
  },
] as const;

test('les jetons sont ceux que la passerelle lit', () => {
  expect(SURFACE_CAPABILITIES).toEqual(IDENTITY_REF_SURFACE_CAPABILITIES);
});

describe.each(surfaces.map((surface) => [surface.name, surface] as const))('%s sous identity-ref', (_name, surface) => {
  test('une personne réduite revient entière, à toute profondeur ; connue, elle ne coûte plus rien', async () => {
    const { transport, calls } = routedTransport(served({}));
    const deps: Deps = { source: 'gateway', transport, identityRefs: portOn(transport) };
    for (const person of await surface.read(deps)) expect(person).toMatchObject(identity);
    expect(calls().map(pathOf)).toEqual([surface.path, usersEndpoints.identities]);
    expect(tokensOf(calls()[0] as HttpRequest)).toEqual([surface.token]);
    for (const person of await surface.read(deps)) expect(person).toMatchObject(identity);
    expect(calls().slice(2).map(pathOf)).toEqual([surface.path]);
  });

  test('une personne que le serveur tait fait relire la page sans le jeton : jamais une ligne sans nom', async () => {
    const { transport, calls } = routedTransport(served({ silent: true }));
    for (const person of await surface.read({ source: 'gateway', transport, identityRefs: portOn(transport) })) expect(person).toMatchObject(identity);
    expect(tokensOf(calls().at(-1) as HttpRequest)).toEqual([]);
    expect(pathOf(calls().at(-1) as HttpRequest)).toBe(surface.path);
  });

  test('une passerelle d’avant sert entier : une seule lecture', async () => {
    const { transport, calls } = routedTransport(served({ old: true }));
    for (const person of await surface.read({ source: 'gateway', transport, identityRefs: portOn(transport) })) expect(person).toMatchObject(identity);
    expect(calls().map(pathOf)).toEqual([surface.path]);
  });
});

test('les personnes gardées sur l’appareil sont attendues avant d’en demander', async () => {
  const { transport, calls } = routedTransport(served({}));
  const port: IdentityRefPort = portOn(transport, async () => {
    await Promise.resolve();
    port.store.restore([{ ...bob, ring: null }]);
  });
  await loadFeedPage({ source: 'gateway', transport, identityRefs: port });
  expect(calls().map(pathOf)).toEqual([socialEndpoints.posts]);
});

test('un nom propre à une conversation ne devient pas le nom de la personne partout', () => {
  const store = createKnownPeopleStore();
  store.remember(observedPeople([{ sender: { ...bob, id: PARTICIPANT, userId: BOB, displayName: 'Bob du club' } }]));
  expect(store.person(BOB)?.displayName).not.toBe('Bob du club');
  expect(store.idsNeedingIdentity([{ id: BOB, identityVersion: version }])).toEqual([BOB]);
});

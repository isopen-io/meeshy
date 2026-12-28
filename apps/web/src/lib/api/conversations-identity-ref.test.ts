import { describe, expect, test } from 'bun:test';
import * as conversationsEndpoints from '@meeshy/shared/api/endpoints/conversations';
import * as usersEndpoints from '@meeshy/shared/api/endpoints/users';
import { IDENTITY_REF_CAPABILITY as SHARED_IDENTITY_REF_CAPABILITY } from '@meeshy/shared/utils/person-identity';

import { IDENTITY_REF_CAPABILITY, type IdentityRefPort } from '@/lib/people/identity-ref-read';
import { createKnownPeopleStore } from '@/lib/people/known-people-store';
import { pathOf, routedTransport } from '@/test-support/routed-transport';

import { CAPABILITIES_HEADER, CLIENT_CAPABILITIES } from './capabilities';
import { loadConversationsPage } from './conversations';
import { loadConversationsDelta } from './conversations-delta';
import type { ApiResult, HttpRequest, HttpTransport } from './http';
import { createIdentityResolver, loadPersonIdentities } from './person-identities';

const ADA = 'aaaaaaaaaaaaaaaaaaaaaaaa';

const announces = (req: HttpRequest): boolean => (req.headers?.[CAPABILITIES_HEADER] ?? '').split(',').includes(IDENTITY_REF_CAPABILITY);

const account = { id: ADA, username: 'ada', displayName: 'Ada', avatar: 'ada.png', identityVersion: 'v1' };
const listRow = (announced: boolean) => ({
  id: 'c1',
  participants: [announced ? { userId: ADA, user: { id: ADA, identityVersion: 'v1' } } : { userId: ADA, displayName: 'Ada', avatar: 'ada.png', user: account }],
});

const gateway = (req: HttpRequest): ApiResult<unknown> | undefined => {
  if (pathOf(req) === conversationsEndpoints.root) return { ok: true, data: [listRow(announces(req))], meta: { deletedConversationIds: [], deletedConversationIdsTruncated: false } };
  if (pathOf(req) === usersEndpoints.identities) return { ok: true, data: { people: [account] } };
  return undefined;
};

const portOn = (transport: HttpTransport): IdentityRefPort => {
  const store = createKnownPeopleStore();
  return { enabled: true, store, resolver: createIdentityResolver({ store, load: (ids) => loadPersonIdentities(transport, ids) }) };
};

const adaOf = (rows: readonly unknown[]) => (rows[0] as { participants: { displayName?: string; user: { username?: string } }[] }).participants[0];

describe('GET /conversations sous identity-ref (#23274)', () => {
  test('la capacité est celle que la passerelle lit', () => {
    expect(IDENTITY_REF_CAPABILITY).toBe(SHARED_IDENTITY_REF_CAPABILITY);
  });

  test('la page annonce la capacité, résout les personnes réduites et entre ENTIÈRE dans le cache', async () => {
    const { transport, calls } = routedTransport(gateway);
    const result = await loadConversationsPage({ source: 'gateway', transport, identityRefs: portOn(transport) });
    expect(result.ok && adaOf(result.data.conversations)).toMatchObject({ displayName: 'Ada', user: { username: 'ada' } });
    expect(calls().map((req) => [pathOf(req), announces(req)])).toEqual([
      [conversationsEndpoints.root, true],
      [usersEndpoints.identities, false],
    ]);
  });

  test('le delta suit la même loi', async () => {
    const { transport, calls } = routedTransport(gateway);
    const result = await loadConversationsDelta({ transport, since: '2026-12-11T00:00:00.000Z', identityRefs: portOn(transport) });
    expect(result.ok && adaOf(result.data.rows)).toMatchObject({ user: { username: 'ada' } });
    expect(announces(calls()[0] as HttpRequest)).toBe(true);
  });

  test('une ligne qui ARRIVE entière enseigne le nouveau nom de qui était déjà connu (#26651)', async () => {
    const renamed = { ...account, displayName: 'Ada King', identityVersion: 'v2' };
    const { transport } = routedTransport((req) =>
      pathOf(req) === conversationsEndpoints.root ? { ok: true, data: [{ id: 'c1', participants: [{ userId: ADA, displayName: 'Ada King', avatar: 'ada.png', user: renamed }] }] } : undefined,
    );
    const identityRefs = portOn(transport);
    identityRefs.store.remember([account]);
    await loadConversationsPage({ source: 'gateway', transport, identityRefs });
    expect(identityRefs.store.person(ADA)).toMatchObject({ displayName: 'Ada King', identityVersion: 'v2' });
  });

  test('sans port, la liste part sans la capacité et garde toutes les autres (#26643)', async () => {
    const { transport, calls } = routedTransport(gateway);
    await loadConversationsPage({ source: 'gateway', transport });
    expect(calls().map(announces)).toEqual([false]);
    expect(calls().map((req) => req.headers)).toEqual([{ [CAPABILITIES_HEADER]: CLIENT_CAPABILITIES.join(',') }]);
  });
});

/**
 * #26643 — l'auteur du dernier message arrive avec DEUX identifiants : `id` est
 * celui du participant, `userId` celui du compte. Demandé par le premier, il ne
 * se résolvait jamais : la page entière repartait, trois requêtes par lecture.
 */
describe('la liste se lit en une requête quand ses personnes sont connues (#26643)', () => {
  const BOB = 'bbbbbbbbbbbbbbbbbbbbbbbb';
  const bob = { id: BOB, username: 'bob', displayName: 'Bob', avatar: null, identityVersion: 'w1' };
  const sender = (announced: boolean) => ({ id: 'participant-de-bob', userId: BOB, ...(announced ? { identityVersion: 'w1' } : { ...bob, id: 'participant-de-bob' }) });
  const served = (req: HttpRequest): ApiResult<unknown> | undefined => {
    if (pathOf(req) === conversationsEndpoints.root) return { ok: true, data: [{ id: 'c1', participants: [], lastMessage: { id: 'm1', sender: sender(announces(req)) } }] };
    if (pathOf(req) !== usersEndpoints.identities) return undefined;
    const asked = new URLSearchParams(req.path.split('?')[1]).get('ids')?.split(',') ?? [];
    return { ok: true, data: { people: [bob].filter((person) => asked.includes(person.id)) } };
  };

  test('première lecture : la page et UN lot d’identités, jamais la page relue ; la suivante : la page seule', async () => {
    const { transport, calls } = routedTransport(served);
    const identityRefs = portOn(transport);
    const read = () => loadConversationsPage({ source: 'gateway', transport, identityRefs });

    const first = await read();
    expect(calls().map(pathOf)).toEqual([conversationsEndpoints.root, usersEndpoints.identities]);
    expect(calls()[1]?.path).toContain(BOB);
    expect(first.ok && first.data.conversations[0]?.lastMessage?.sender).toMatchObject({ userId: BOB, displayName: 'Bob' });

    const before = calls().length;
    await read();
    expect(calls().slice(before).map(pathOf)).toEqual([conversationsEndpoints.root]);
  });
});

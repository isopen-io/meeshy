import { describe, expect, test } from 'bun:test';
import * as usersEndpoints from '@meeshy/shared/api/endpoints/users';

import { createKnownPeopleStore } from '@/lib/people/known-people-store';
import { pathOf, routedTransport } from '@/test-support/routed-transport';

import type { ApiResult, HttpRequest } from './http';
import { createIdentityResolver, IDENTITIES_BATCH, loadPersonIdentities } from './person-identities';

const idOf = (n: number): string => n.toString(16).padStart(24, '0');
const idsOf = (req: HttpRequest): readonly string[] => new URL(req.path, 'https://x.test').searchParams.get('ids')?.split(',') ?? [];

const servedPeople = (req: HttpRequest): ApiResult<unknown> | undefined =>
  pathOf(req) === usersEndpoints.identities
    ? { ok: true, data: { people: idsOf(req).map((id) => ({ id, username: `u${id.slice(-3)}`, displayName: null, avatar: null, identityVersion: 'v1' })) } }
    : undefined;

describe('les identités par lot (#23274, GET /users/identities)', () => {
  test('demande les identifiants triés, une seule fois chacun, et rend les personnes servies', async () => {
    const { transport, calls } = routedTransport(servedPeople);
    const result = await loadPersonIdentities(transport, [idOf(2), idOf(1), idOf(2)]);
    expect(calls().map((req) => idsOf(req))).toEqual([[idOf(1), idOf(2)]]);
    expect(result.ok && result.data.map((person) => person.id)).toEqual([idOf(1), idOf(2)]);
  });

  test('ne demande que les versions inconnues ou périmées, par lots de 100, et range ce qu’il apprend', async () => {
    const { transport, calls } = routedTransport(servedPeople);
    const store = createKnownPeopleStore();
    store.remember([{ id: idOf(0), username: 'zero', identityVersion: 'v1' }]);
    const resolver = createIdentityResolver({ store, load: (ids) => loadPersonIdentities(transport, ids) });
    const refs = Array.from({ length: IDENTITIES_BATCH + 51 }, (_, n) => ({ id: idOf(n), identityVersion: 'v1' }));
    expect(await resolver.resolve(refs)).toBeNull();
    expect(calls().map((req) => idsOf(req).length)).toEqual([IDENTITIES_BATCH, 50]);
    expect(store.person(idOf(150))?.identityVersion).toBe('v1');
  });

  test('deux demandes concurrentes de la même personne ne partent qu’une fois', async () => {
    const { transport, calls } = routedTransport(servedPeople);
    const resolver = createIdentityResolver({ store: createKnownPeopleStore(), load: (ids) => loadPersonIdentities(transport, ids) });
    const ref = { id: idOf(7), identityVersion: 'v1' };
    await Promise.all([resolver.resolve([ref]), resolver.resolve([ref])]);
    expect(calls()).toHaveLength(1);
  });

  test('un refus de budget est rendu à l’appelant, jamais rejoué, et laisse le cache intact', async () => {
    const { transport, calls } = routedTransport(() => ({ ok: false, status: 429, error: 'budget', code: 'IDENTITY_LOOKUP_BUDGET_EXCEEDED' }));
    const store = createKnownPeopleStore();
    store.remember([{ id: idOf(1), username: 'un', displayName: 'Un', identityVersion: 'v0' }]);
    const resolver = createIdentityResolver({ store, load: (ids) => loadPersonIdentities(transport, ids) });
    const failure = await resolver.resolve([{ id: idOf(1), identityVersion: 'v1' }]);
    expect(failure).toMatchObject({ status: 429, code: 'IDENTITY_LOOKUP_BUDGET_EXCEEDED' });
    expect(calls()).toHaveLength(1);
    expect(store.person(idOf(1))).toMatchObject({ displayName: 'Un', identityVersion: 'v0' });
  });
});

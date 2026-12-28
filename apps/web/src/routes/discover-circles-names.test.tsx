import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import type { FriendRequestRecord, PersonSummary } from '@/lib/api/friend-requests';
import type { ApiResult, HttpRequest, HttpTransport } from '@/lib/api/http';
import { profileRepaintOfUserUpdated, repaintProfile } from '@/lib/api/my-portrait';
import { appQueryClient } from '@/lib/api/query-client';
import { RELATION_LINKS_QUERY_KEY, relationLinksQueryOptions, type RelationDeps, type RelationLink } from '@/lib/api/relations';
import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { fixtureRealtimeSettled } from '@/test-support/fixture-realtime-settled';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CirclesPanel } from './discover-circles';

/**
 * QUI SONT LES PERSONNES DE « MES CERCLES » (#26653) — la passerelle joint leur identité aux liens
 * (`GET /relations?expand=identity`, #19401). Même loi qu'iOS (`CirclePeopleDirectory`) et Android
 * (`RelationsRepository.people`) : ce que mes contacts et mes demandes savent déjà, puis l'identité jointe, puis la fiche
 * publique de qui reste, quarante au plus.
 *
 * Le double répond comme `services/gateway/src/routes/relations/read.ts` : l'identité n'est là que demandée, et une
 * passerelle d'avant ignore la question.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, settle, settleUntil, unmountAll } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadCirclesCatalog('fr'), fixtureRealtimeSettled()]);
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => {
  unmountAll();
  appQueryClient.clear();
});

type Served = { readonly id: string; readonly username: string; readonly displayName: string | null };

const personAt = (index: number, name: string): Served => ({ id: `65f${String(index).padStart(21, '0')}`, username: name.toLowerCase(), displayName: name });
const ADA = personAt(1, 'Ada');
const BOB = personAt(2, 'Bob');
const CLEO = personAt(3, 'Cleo');
const TROIS = [ADA, BOB, CLEO];

const wireLink = ({ id }: Served) => ({
  userId: id,
  effectiveLevel: 'ACQUAINTANCE',
  grantedByMe: 'ACQUAINTANCE',
  since: '2026-12-01T09:00:00.000Z',
  progress: { activeWeeks: 0, needed: null, missing: [] },
  eligibleFor: null,
});

const wireIdentity = ({ username, displayName }: Served) => ({ username, displayName, avatar: null, avatarRing: null });

type Gateway = {
  readonly people?: readonly Served[];
  /** Une passerelle d'avant #19401 ne connaît pas `expand` : elle répond la liste nue. */
  readonly knowsExpand?: boolean;
  readonly unreadable?: readonly Served[];
  readonly links?: () => Promise<ApiResult<unknown>> | null;
};

function gatewayOf({ people = TROIS, knowsExpand = true, unreadable = [], links = () => null }: Gateway = {}) {
  const paths: string[] = [];
  const answer = ({ path }: HttpRequest): Promise<ApiResult<unknown>> => {
    paths.push(path);
    const { pathname, searchParams } = new URL(path, 'https://gate.example');
    if (pathname === '/api/v1/relations') {
      const named = knowsExpand && searchParams.get('expand') === 'identity';
      const rows = people.map((person) => ({ ...wireLink(person), ...(named && !unreadable.includes(person) ? { identity: wireIdentity(person) } : {}) }));
      return links() ?? Promise.resolve({ ok: true, data: rows });
    }
    const person = people.find(({ id }) => pathname === `/api/v1/directory/people/${id}`);
    return Promise.resolve(person === undefined ? { ok: false, status: 404, error: 'User not found' } : { ok: true, data: { ...person, avatar: null } });
  };
  const deps: RelationDeps = { source: 'gateway', transport: { request: answer } as unknown as HttpTransport };
  const profiles = () => paths.filter((path) => path.includes('/directory/people/'));
  return { deps, paths, profiles };
}

const accepted = (person: PersonSummary): FriendRequestRecord => ({
  id: `f-${person.id}`,
  senderId: person.id,
  receiverId: 'u-me',
  status: 'accepted',
  message: null,
  createdAt: '2026-11-01T09:00:00.000Z',
  sender: person,
  receiver: null,
});

const noop = () => undefined;

const panel = (deps: RelationDeps, friends: readonly FriendRequestRecord[] = []) => (
  <CirclesPanel
    language="fr"
    enabled
    online
    now={new Date('2026-12-28T12:00:00.000Z')}
    received={[]}
    sent={[]}
    accepted={friends}
    requestHandlers={{ onAccept: noop, onReject: noop, onCancel: noop, onRitual: noop }}
    onRaise={noop}
    onFindContacts={noop}
    onRename={() => Promise.resolve('done')}
    deps={deps}
  />
);

const WITH_NAMES = '/api/v1/relations?expand=identity';
const namesIn = (host: HTMLElement) => [...host.querySelectorAll('[data-circle-link]')].map((row) => TROIS.find(({ displayName }) => row.textContent?.includes(displayName ?? '') === true)?.displayName ?? null);

const heldLink = ({ id }: Served, identity?: PersonSummary | null): RelationLink => ({
  userId: id,
  effectiveLevel: 'ACQUAINTANCE',
  grantedByMe: 'ACQUAINTANCE',
  since: null,
  progress: { activeWeeks: 0, needed: null, missing: [] },
  eligibleFor: null,
  ...(identity === undefined ? {} : { identity }),
});

describe('« Mes cercles » nomme ses personnes', () => {
  test('trois inconnus servis avec leur identité : une lecture, aucune fiche', async () => {
    const { deps, paths } = gatewayOf();
    const host = await mount(panel(deps));
    await settleUntil(() => namesIn(host).join() === 'Ada,Bob,Cleo', 'les trois noms');
    await settle();
    expect(paths).toEqual([WITH_NAMES]);
  });

  test('une passerelle qui ne joint pas l’identité : la fiche de chacun est encore lue, quarante au plus', async () => {
    const crowd = [...TROIS, ...Array.from({ length: 42 }, (_, index) => personAt(index + 4, `Zoe${index}`))];
    const { deps, paths, profiles } = gatewayOf({ people: crowd, knowsExpand: false });
    const host = await mount(panel(deps));
    await settleUntil(() => namesIn(host).filter((name) => name !== null).length === 3, 'les noms des fiches');
    expect(paths[0]).toBe(WITH_NAMES);
    expect(paths.length - profiles().length).toBe(1);
    expect(profiles()).toHaveLength(40);
  });

  test('un seul compte sans identité lisible ne coûte que SA fiche', async () => {
    const { deps, profiles } = gatewayOf({ unreadable: [BOB] });
    const host = await mount(panel(deps));
    await settleUntil(() => namesIn(host).join() === 'Ada,Bob,Cleo', 'les trois noms');
    expect(profiles().map((path) => path.includes(BOB.id))).toEqual([true]);
  });

  test('la liste lue à l’instant par une autre surface, sans les noms : elle se redemande une fois avec eux, et reste peinte', async () => {
    appQueryClient.setQueryData(RELATION_LINKS_QUERY_KEY, TROIS.map((person) => heldLink(person)));
    const { deps, paths } = gatewayOf();
    const host = await mount(panel(deps));
    expect(host.querySelector('[data-discover-skeleton]')).toBeNull();
    await settleUntil(() => namesIn(host).join() === 'Ada,Bob,Cleo', 'les trois noms');
    await settle();
    expect(paths).toEqual([WITH_NAMES]);
  });

  test('l’écran ouvert pendant la lecture d’une autre surface : les noms suivent, sans fiche', async () => {
    const answers: Array<(result: ApiResult<unknown>) => void> = [];
    const first = gatewayOf({ links: () => new Promise((resolve) => answers.push(resolve)) });
    const opening = appQueryClient.prefetchQuery(relationLinksQueryOptions(first.deps));
    const { deps, paths } = gatewayOf();
    const host = await mount(panel(deps));
    expect(paths).toEqual([]);
    await act(async () => {
      answers.forEach((answer) => answer({ ok: true, data: TROIS.map(wireLink) }));
      await opening;
    });
    await settleUntil(() => namesIn(host).join() === 'Ada,Bob,Cleo', 'les trois noms');
    expect(first.paths).toEqual(['/api/v1/relations']);
    expect(paths).toEqual([WITH_NAMES]);
  });

  test('la relecture refusée : la liste reste, et les fiches disent les noms', async () => {
    appQueryClient.setQueryData(RELATION_LINKS_QUERY_KEY, TROIS.map((person) => heldLink(person)));
    const { deps, paths, profiles } = gatewayOf({ links: () => Promise.resolve({ ok: false, status: 403, error: 'refus' }) });
    const host = await mount(panel(deps));
    await settleUntil(() => namesIn(host).join() === 'Ada,Bob,Cleo', 'les trois noms');
    expect(paths.length - profiles().length).toBe(1);
    expect(profiles()).toHaveLength(3);
  });

  test('une personne qui change de nom pendant que l’écran est ouvert : son nouveau nom, sans requête', async () => {
    const { deps, paths } = gatewayOf();
    const host = await mount(panel(deps));
    await settleUntil(() => namesIn(host).join() === 'Ada,Bob,Cleo', 'les trois noms');
    const update = profileRepaintOfUserUpdated({ userId: BOB.id, changes: { username: 'bob', displayName: 'Robert', firstName: null, lastName: null } });
    await act(async () => {
      if (update !== null) repaintProfile(appQueryClient, update);
    });
    await settleUntil(() => host.textContent?.includes('Robert') === true, 'le nouveau nom');
    expect(namesIn(host)).toEqual(['Ada', 'Cleo', null]);
    expect(paths).toEqual([WITH_NAMES]);
  });

  test('qui est déjà dans mes contacts garde le nom de mon carnet, et ne fait rien demander', async () => {
    appQueryClient.setQueryData(RELATION_LINKS_QUERY_KEY, [heldLink(ADA)]);
    const { deps, paths } = gatewayOf();
    const host = await mount(panel(deps, [accepted({ ...ADA, avatar: null, contactName: 'Tata Ada' })]));
    await settle();
    expect(host.textContent).toContain('Tata Ada');
    expect(paths).toEqual([]);

    unmountAll();
    appQueryClient.setQueryData(RELATION_LINKS_QUERY_KEY, [heldLink(ADA, { ...ADA, avatar: null })]);
    const named = await mount(panel(deps, [accepted({ ...ADA, avatar: null, contactName: 'Tata Ada' })]));
    expect(named.textContent).toContain('Tata Ada');
    expect(paths).toEqual([]);
  });
});

import { QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactElement } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { communitiesQueryKey, type CommunitySummary } from '@/lib/api/communities';
import type { PersonSummary } from '@/lib/api/friend-requests';
import { globalSearchKey } from '@/lib/api/global-search';
import { appQueryClient } from '@/lib/api/query-client';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { communitySearchKey, useEverywhereCommunities, useEverywhereMessages, useEverywherePeople } from './use-global-search';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();
const pending = () => new Promise<never>(() => undefined);

beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  mounter.unmountAll();
  appQueryClient.clear();
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const settle = (ms: number) => act(async () => new Promise<void>((resolve) => setTimeout(resolve, ms)));

const ada: PersonSummary = { id: 'u-ada', username: 'ada', displayName: 'Ada', avatar: null };

function PeopleProbe({ raw }: { readonly raw: string }) {
  const search = useEverywherePeople(raw);
  return <output data-people={search.people.map((person) => person.id).join(',')} data-revalidating={String(search.revalidating)} />;
}

function MessagesProbe({ raw }: { readonly raw: string }) {
  const search = useEverywhereMessages(raw);
  return <output data-hits={search.hits.map((hit) => hit.id).join(',')} data-revalidating={String(search.revalidating)} />;
}

const wrap = (node: ReactElement) => <QueryClientProvider client={appQueryClient}>{node}</QueryClientProvider>;
const read = (host: ParentNode, name: string) => host.querySelector('output')?.getAttribute(name);

describe('affiner une recherche déjà servie garde ses résultats et le dit', () => {
  test('personnes : la requête suivante garde les rangées et signale la relecture ; effacée, plus rien', async () => {
    appQueryClient.setQueryData(['global-search', 'people', 'plage'], [ada]);
    void appQueryClient.prefetchQuery({ queryKey: ['global-search', 'people', 'plages'], queryFn: pending });
    const host = await mounter.mount(wrap(<PeopleProbe raw="plage" />));
    expect(read(host, 'data-people')).toBe('u-ada');
    expect(read(host, 'data-revalidating')).toBe('false');
    await mounter.rerender(host, wrap(<PeopleProbe raw="plages" />));
    await settle(340);
    expect(read(host, 'data-people')).toBe('u-ada');
    expect(read(host, 'data-revalidating')).toBe('true');
    await mounter.rerender(host, wrap(<PeopleProbe raw="" />));
    await settle(340);
    expect(read(host, 'data-people')).toBe('');
    expect(read(host, 'data-revalidating')).toBe('false');
  });

  test('messages : la requête suivante garde les rangées et signale la relecture', async () => {
    appQueryClient.setQueryData(globalSearchKey('messages', 'plage'), {
      pages: [{ hits: [{ id: 'm-1' }], nextCursor: null }],
      pageParams: [null],
    });
    void appQueryClient.prefetchInfiniteQuery({ queryKey: globalSearchKey('messages', 'plages'), queryFn: pending, initialPageParam: null, getNextPageParam: () => undefined });
    const host = await mounter.mount(wrap(<MessagesProbe raw="plage" />));
    expect(read(host, 'data-hits')).toBe('m-1');
    await mounter.rerender(host, wrap(<MessagesProbe raw="plages" />));
    await settle(340);
    expect(read(host, 'data-hits')).toBe('m-1');
    expect(read(host, 'data-revalidating')).toBe('true');
  });
});

const community = (id: string, name: string, isPrivate = false): CommunitySummary => ({
  id,
  identifier: id,
  name,
  description: null,
  avatar: null,
  banner: null,
  isPrivate,
  createdBy: null,
  memberCount: 2,
  conversationCount: 0,
});

function CommunitiesProbe({ raw }: { readonly raw: string }) {
  const search = useEverywhereCommunities(raw);
  return <output data-communities={search.communities.map((row) => row.id).join(',')} data-state={search.state} />;
}

describe('#25788 — l’onglet Communautés sert le cache d’abord', () => {
  test('mes communautés paraissent sans attendre la passerelle, les publiques suivent sans doublon', async () => {
    appQueryClient.setQueryData(communitiesQueryKey(''), { pages: [{ communities: [community('c-club', 'Club Plage', true), community('c-jazz', 'Jazz')], nextOffset: null }], pageParams: [0] });
    void appQueryClient.prefetchQuery({ queryKey: communitySearchKey('plage'), queryFn: pending });
    const host = await mounter.mount(wrap(<CommunitiesProbe raw="plage" />));
    expect(read(host, 'data-communities')).toBe('c-club');
    expect(read(host, 'data-state')).toBe('loading');
    appQueryClient.setQueryData(communitySearchKey('plage'), [community('c-club', 'Club Plage', true), community('c-pub', 'Plage publique')]);
    await settle(0);
    expect(read(host, 'data-communities')).toBe('c-club,c-pub');
    expect(read(host, 'data-state')).toBe('ready');
  });
});

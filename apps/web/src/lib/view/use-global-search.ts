import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useStore } from 'zustand/react';

import { unwrap } from '@/lib/api/client';
import { communitiesQueryOptions } from '@/lib/api/communities';
import { apiDeps } from '@/lib/api/deps';
import {
  GLOBAL_SEARCH_DEBOUNCE_MS,
  globalSearchKey,
  searchableQuery,
  searchEverywhereMessages,
  searchEverywherePosts,
  searchPublicCommunities,
  type MessageSearchResults,
  type PostSearchResults,
} from '@/lib/api/global-search';
import { sessionStore } from '@/lib/api/session';
import { searchUsers } from '@/lib/api/users-search';
import { useOnline } from '@/lib/net/online';

import { communitySearchResults, searchStateOf } from './global-search-state';
import { useDebouncedValue } from './use-media-hub-index';

/**
 * LES LECTURES DE LA RECHERCHE GÉNÉRALE (#14619, #14620) — temporisées
 * (300 ms, comme la recherche des appels et iOS), muettes sous deux
 * caractères, et SERVIES DEPUIS LE CACHE pour une requête déjà faite : revenir
 * sur « plage » repeint ses résultats sans attendre le réseau.
 */

const STALE_TIME = 30_000;

function useSettledQuery(raw: string): string | null {
  return searchableQuery(useDebouncedValue(raw, GLOBAL_SEARCH_DEBOUNCE_MS));
}

export function useEverywhereMessages(raw: string, enabled = true) {
  const query = useSettledQuery(raw);
  const online = useOnline();
  const page = useInfiniteQuery({
    queryKey: globalSearchKey('messages', query ?? ''),
    enabled: enabled && query !== null,
    staleTime: STALE_TIME,
    placeholderData: keepPreviousData,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => searchEverywhereMessages({ ...apiDeps, query: query ?? '', cursor: pageParam, signal }).then(unwrap),
    getNextPageParam: (last: MessageSearchResults) => last.nextCursor ?? undefined,
  });
  const served = query === null ? undefined : page.data;
  const hits = useMemo(() => (served?.pages ?? []).flatMap((p) => p.hits), [served]);
  return {
    query,
    hits,
    state: searchStateOf({ query: enabled ? query : null, isPending: page.isPending, isError: page.isError, online }),
    revalidating: query !== null && page.isPlaceholderData && page.isFetching,
    hasMore: page.hasNextPage,
    busy: page.isFetchingNextPage,
    more: () => void page.fetchNextPage(),
    retry: () => void page.refetch(),
  };
}

export function useEverywherePosts(raw: string, enabled = true) {
  const query = useSettledQuery(raw);
  const online = useOnline();
  const page = useInfiniteQuery({
    queryKey: globalSearchKey('posts', query ?? ''),
    enabled: enabled && query !== null,
    staleTime: STALE_TIME,
    placeholderData: keepPreviousData,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => searchEverywherePosts({ ...apiDeps, query: query ?? '', cursor: pageParam, signal }).then(unwrap),
    getNextPageParam: (last: PostSearchResults) => last.nextCursor ?? undefined,
  });
  const served = query === null ? undefined : page.data;
  const posts = useMemo(() => (served?.pages ?? []).flatMap((p) => p.posts), [served]);
  return {
    query,
    posts,
    state: searchStateOf({ query: enabled ? query : null, isPending: page.isPending, isError: page.isError, online }),
    revalidating: query !== null && page.isPlaceholderData && page.isFetching,
    hasMore: page.hasNextPage,
    busy: page.isFetchingNextPage,
    more: () => void page.fetchNextPage(),
    retry: () => void page.refetch(),
  };
}

export function useEverywherePeople(raw: string, enabled = true) {
  const query = useSettledQuery(raw);
  const online = useOnline();
  const result = useQuery({
    queryKey: ['global-search', 'people', query?.toLocaleLowerCase() ?? ''],
    enabled: enabled && query !== null,
    staleTime: STALE_TIME,
    placeholderData: keepPreviousData,
    queryFn: async () => unwrap(await searchUsers(apiDeps, query ?? '')),
  });
  return {
    query,
    people: query === null ? [] : result.data ?? [],
    revalidating: query !== null && result.isPlaceholderData && result.isFetching,
    state: searchStateOf({ query: enabled ? query : null, isPending: result.isPending, isError: result.isError, online }),
    retry: () => void result.refetch(),
  };
}

export const communitySearchKey = (query: string) => ['global-search', 'communities', query.trim().toLocaleLowerCase()] as const;

/**
 * #25788 — miroir `GlobalSearchViewModel.searchCommunities` (iOS, #24500) :
 * MES communautés depuis le cache persisté de l'écran « Communautés »
 * paraissent sans attendre, les publiques servies suivent. Une panne de la
 * passerelle se dit, et n'efface pas ce que le cache a déjà rendu.
 */
export function useEverywhereCommunities(raw: string, enabled = true) {
  const query = useSettledQuery(raw);
  const online = useOnline();
  const signedIn = useStore(sessionStore, (state) => state.session.status === 'authenticated');
  const own = useInfiniteQuery({ ...communitiesQueryOptions(apiDeps, ''), enabled: enabled && (apiDeps.source === 'fixtures' || signedIn) });
  const result = useQuery({
    queryKey: communitySearchKey(query ?? ''),
    enabled: enabled && query !== null,
    staleTime: STALE_TIME,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) => unwrap(await searchPublicCommunities({ ...apiDeps, query: query ?? '', signal })),
  });
  const mine = useMemo(() => (own.data?.pages ?? []).flatMap((page) => page.communities), [own.data]);
  const served = query === null ? undefined : result.data;
  const communities = useMemo(() => communitySearchResults({ query, mine, served: served ?? [] }), [query, mine, served]);
  return {
    query,
    communities,
    revalidating: query !== null && result.isPlaceholderData && result.isFetching,
    state: searchStateOf({ query: enabled ? query : null, isPending: result.isPending, isError: result.isError, online }),
    retry: () => void result.refetch(),
  };
}

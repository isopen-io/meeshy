import { describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';

import { performSetCommunityLinkPrivate } from './community-link-privacy';
import { COMMUNITY_LINKS_QUERY_KEY, decodeCommunityLink, type CommunityLink } from './community-links';
import type { ApiResult, HttpTransport } from './http';

type Recorded = { readonly method: string; readonly path: string; readonly body?: unknown };

function transportReturning(result: ApiResult<unknown>, onRequest?: () => void) {
  const requests: Recorded[] = [];
  const transport = {
    request: async (req: Recorded) => {
      requests.push({ method: req.method, path: req.path, ...(req.body === undefined ? {} : { body: req.body }) });
      onRequest?.();
      return result;
    },
  } as unknown as HttpTransport;
  return { transport, requests };
}

const seeded = (isPrivate: boolean) => {
  const queryClient = new QueryClient();
  const link = decodeCommunityLink({ id: 'cm1', name: 'Meeshy Paris', identifier: 'mshy_paris', role: 'admin', isPrivate }) as CommunityLink;
  queryClient.setQueryData<readonly CommunityLink[]>(COMMUNITY_LINKS_QUERY_KEY, [link]);
  return { queryClient, link };
};

const cachedPrivate = (queryClient: QueryClient) => queryClient.getQueryData<readonly CommunityLink[]>(COMMUNITY_LINKS_QUERY_KEY)?.[0]?.isPrivate;

describe('fermer ou rouvrir les entrées d’une communauté, depuis la fiche de son lien', () => {
  test('optimiste : la fiche change AVANT la réponse, et seule la confidentialité part, sur la route existante', async () => {
    const { queryClient, link } = seeded(false);
    const seen: (boolean | undefined)[] = [];
    const { transport, requests } = transportReturning({ ok: true, data: { id: 'cm1', name: 'Meeshy Paris', isPrivate: true } }, () => seen.push(cachedPrivate(queryClient)));
    const outcome = await performSetCommunityLinkPrivate({ link, isPrivate: true, deps: { source: 'gateway', transport, queryClient, isOnline: () => true } });
    expect(outcome).toBe('done');
    expect(seen).toEqual([true]);
    expect(requests).toEqual([{ method: 'PUT', path: '/api/v1/communities/cm1', body: { isPrivate: true } }]);
  });

  test('un refus remet la fiche telle qu’elle était', async () => {
    const { queryClient, link } = seeded(false);
    const { transport } = transportReturning({ ok: false, status: 403, error: 'non' });
    expect(await performSetCommunityLinkPrivate({ link, isPrivate: true, deps: { source: 'gateway', transport, queryClient, isOnline: () => true } })).toBe('failed');
    expect(cachedPrivate(queryClient)).toBe(false);
  });

  test('hors ligne : rien ne part, rien ne change', async () => {
    const { queryClient, link } = seeded(false);
    const { transport, requests } = transportReturning({ ok: true, data: null });
    expect(await performSetCommunityLinkPrivate({ link, isPrivate: true, deps: { source: 'gateway', transport, queryClient, isOnline: () => false } })).toBe('offline');
    expect(requests).toHaveLength(0);
    expect(cachedPrivate(queryClient)).toBe(false);
  });
});

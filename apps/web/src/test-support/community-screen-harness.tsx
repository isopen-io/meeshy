import { QueryClientProvider } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll } from 'bun:test';
import { act } from 'react';

import { communityQueryKey, type CommunitySummary } from '@/lib/api/communities';
import { apiDeps } from '@/lib/api/deps';
import type { ApiResult, HttpRequest } from '@/lib/api/http';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore, type AuthenticatedSession } from '@/lib/api/session';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadCommunityMembershipCatalog } from '@/lib/i18n-community-membership-catalog';
import { Router, navigate } from '@/routes/route-table';

import { createActMounter } from './act-mount';
import { stubGlobal, type RendreGlobal } from './global-patch';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from './happy-dom-environment';
import { routedTransport, type RoutedReply } from './routed-transport';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

export const VIEWER_ID = 'u-owner';

const ACCOUNT = {
  status: 'authenticated',
  token: 'jwt',
  sessionToken: 's',
  expiresAt: Number.MAX_SAFE_INTEGER,
  user: { id: VIEWER_ID, username: 'owner', displayName: 'Owner' },
} as unknown as AuthenticatedSession;

export const communityFixture = (overrides: Partial<CommunitySummary> = {}): CommunitySummary => ({
  id: 'm-club',
  identifier: 'mshy_club',
  name: 'Club',
  description: null,
  avatar: null,
  banner: null,
  isPrivate: false,
  createdBy: VIEWER_ID,
  memberCount: 3,
  conversationCount: 0,
  viewerRole: 'admin',
  ...overrides,
});

export const tick = (ms = 10) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });

export function setupCommunityScreenTests() {
  const mounter = createActMounter();
  const restores: RendreGlobal[] = [];

  beforeAll(async () => {
    ensureHappyDomRegistered({ url: 'http://localhost/' });
    globals.IS_REACT_ACT_ENVIRONMENT = true;
    await loadInterfaceCatalog('fr');
    await loadCommunityMembershipCatalog('fr');
  });

  afterEach(() => {
    mounter.unmountAll();
    appQueryClient.clear();
    navigate('/', true);
    restores.splice(0).reverse().forEach((restore) => restore());
    sessionStore.setState({ session: { status: 'anonymous' } });
  });

  afterAll(async () => {
    delete globals.IS_REACT_ACT_ENVIRONMENT;
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
    await releaseHappyDomIfRegistered();
  });

  const mountAt = async ({
    url,
    community,
    ready,
    replies = [],
    seed = () => undefined,
  }: {
    readonly url: string;
    readonly community: CommunitySummary;
    readonly ready: string;
    readonly replies?: readonly RoutedReply[];
    readonly seed?: () => void;
  }) => {
    const gateway = routedTransport(...replies, (request: HttpRequest): ApiResult<unknown> | undefined => (request.method === 'GET' ? { ok: false, status: 503, error: 'hors témoin' } : undefined));
    restores.push(stubGlobal(apiDeps, 'transport', gateway.transport), stubGlobal(apiDeps, 'source', 'gateway'));
    sessionStore.setState({ session: ACCOUNT });
    await tick();
    appQueryClient.setQueryData(communityQueryKey(community.id), community);
    seed();
    navigate(url, true);
    const host = await mounter.mount(
      <Router wrap={(children) => <QueryClientProvider client={appQueryClient}>{children}</QueryClientProvider>} skeleton={<div data-route-pending />} />,
    );
    for (let attempt = 0; attempt < 80 && host.querySelector(ready) === null; attempt += 1) await tick();
    if (host.querySelector(ready) === null) throw new Error(`écran ${ready} jamais monté sur ${url}`);
    await tick();
    return { host, calls: gateway.calls };
  };

  const waitFor = async (host: ParentNode, selector: string) => {
    for (let attempt = 0; attempt < 80 && host.querySelector(selector) === null; attempt += 1) await tick();
    return host.querySelector<HTMLElement>(selector);
  };

  return { mounter, mountAt, waitFor };
}

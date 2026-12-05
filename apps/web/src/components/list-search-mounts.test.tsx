import { QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { appQueryClient } from '@/lib/api/query-client';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadGlobalSearchCatalog } from '@/lib/i18n-global-search-catalog';
import { createRouter, navigate } from '@/lib/router';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { GlobalSearchOverlay } from './list-search-mounts';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/chats' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadInterfaceCatalog('fr'), loadGlobalSearchCatalog('fr'), import('./global-search-screen')]);
});

afterEach(() => {
  mounter.unmountAll();
  navigate('/chats', true);
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const { Router } = createRouter({ chats: { pattern: '/chats', screen: async () => ({ default: () => <GlobalSearchOverlay /> }) } }, () => <p>absent</p>);

const settle = (ms: number) => act(async () => new Promise<void>((resolve) => setTimeout(resolve, ms)));

describe('la recherche générale entre et sort en glissé, comme la présentation iOS', () => {
  test('fermée, elle reste peinte le temps de sa sortie, inerte, puis s’en va', async () => {
    navigate('/chats?search=li', true);
    const host = await mounter.mount(
      <QueryClientProvider client={appQueryClient}>
        <Router wrap={(children) => children} skeleton={null} />
      </QueryClientProvider>,
    );
    await settle(30);
    const opened = host.querySelector<HTMLElement>('[data-global-search][role="dialog"]');
    expect(opened?.hasAttribute('data-layer-motion')).toBe(true);
    expect(opened?.hasAttribute('data-leaving')).toBe(false);
    await act(async () => navigate('/chats', true));
    const leaving = host.querySelector<HTMLElement>('[data-global-search][role="dialog"]');
    expect(leaving?.hasAttribute('data-leaving')).toBe(true);
    expect(leaving?.hasAttribute('inert')).toBe(true);
    await settle(260);
    expect(host.querySelector('[data-global-search]')).toBeNull();
  });
});

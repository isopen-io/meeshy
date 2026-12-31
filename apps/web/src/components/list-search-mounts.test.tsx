import { QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { appQueryClient } from '@/lib/api/query-client';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadGlobalSearchCatalog } from '@/lib/i18n-global-search-catalog';
import { createRouter, navigate, useSearch } from '@/lib/router';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import GlobalSearchCover from './global-search-cover';
import { GlobalSearchOverlay } from './list-search-mounts';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/chats' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadInterfaceCatalog('fr'), loadGlobalSearchCatalog('fr'), import('./global-search-cover')]);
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
  test('fermée, elle quitte la modale au premier instant, reste montée le temps de sa sortie, puis s’en va', async () => {
    navigate('/chats?search=li', true);
    const host = await mounter.mount(
      <QueryClientProvider client={appQueryClient}>
        <Router wrap={(children) => children} skeleton={null} />
      </QueryClientProvider>,
    );
    await settle(30);
    const opened = host.querySelector<HTMLDialogElement>('dialog[data-global-search]');
    expect(opened?.hasAttribute('data-layer-motion')).toBe(true);
    expect(opened?.open).toBe(true);
    await act(async () => navigate('/chats', true));
    const leaving = host.querySelector<HTMLDialogElement>('dialog[data-global-search]');
    expect(leaving).toBe(opened);
    expect(leaving?.open).toBe(false);
    await settle(260);
    expect(host.querySelector('[data-global-search]')).toBeNull();
  });
});

const openAt = async (url: string, Host: typeof Router = Router) => {
  navigate(url, true);
  const host = await mounter.mount(
    <QueryClientProvider client={appQueryClient}>
      <Host wrap={(children) => children} skeleton={null} />
    </QueryClientProvider>,
  );
  await settle(30);
  return host;
};
const dialogOf = (host: ParentNode) => host.querySelector<HTMLDialogElement>('dialog[data-global-search]');
const address = () => new URLSearchParams(window.location.search);
const back = async () => {
  await act(async () => window.history.back());
  await settle(260);
};

/** L'atterrissage à froid : aucune entrée de l'application ne précède, quoi qu'aient fait les témoins d'avant. */
const never = () => false;
function ColdLanding() {
  const [params] = useSearch();
  const query = params.get('search');
  return query === null ? null : <GlobalSearchCover query={query} leaving={false} hasNavigated={never} />;
}
const { Router: ColdRouter } = createRouter({ chats: { pattern: '/chats', screen: async () => ({ default: ColdLanding }) } }, () => <p>absent</p>);

describe('ouverte à froid par son adresse, le retour matériel ferme la recherche sans quitter la liste (#18334)', () => {
  test('le retour rend la liste, et la croix aussi', async () => {
    const host = await openAt('/chats?search=li', ColdRouter);
    expect(dialogOf(host)?.open).toBe(true);
    await back();
    expect(`${window.location.pathname}${window.location.search}`).toBe('/chats');
    expect(dialogOf(host)).toBeNull();

    mounter.unmountAll();
    const again = await openAt('/chats?search=li&tab=posts', ColdRouter);
    await mounter.click(again.querySelector<HTMLButtonElement>('[data-global-search-close]'));
    await settle(260);
    expect(`${window.location.pathname}${window.location.search}`).toBe('/chats');
    expect(dialogOf(again)).toBeNull();
  });
});

describe('la requête et l’onglet vivent dans l’adresse, et survivent au retour d’un résultat (#18334)', () => {
  test('la saisie posée et l’onglet choisi s’y écrivent sans empiler d’entrée', async () => {
    const host = await openAt('/chats?search=li');
    const length = window.history.length;
    mounter.type(host, 'input[type="search"]', 'plage');
    await mounter.click(host.querySelector<HTMLButtonElement>('[data-search-tab="posts"]'));
    await settle(400);
    expect(address().get('search')).toBe('plage');
    expect(address().get('tab')).toBe('posts');
    expect(window.history.length).toBe(length);
  });

  test('effacer la saisie garde la recherche ouverte', async () => {
    const host = await openAt('/chats?search=plage');
    await mounter.click(host.querySelector<HTMLButtonElement>('[aria-label="Effacer la recherche"]'));
    await settle(400);
    expect(dialogOf(host)?.open).toBe(true);
    expect(address().get('search')).toBe('');
  });

  test('un résultat ouvert aussitôt après la frappe ramène à la requête et à l’onglet quittés', async () => {
    const host = await openAt('/chats?search=li');
    mounter.type(host, 'input[type="search"]', 'plages');
    await mounter.click(host.querySelector<HTMLButtonElement>('[data-search-tab="people"]'));
    const result = document.createElement('a');
    result.addEventListener('click', () => navigate('/chats'));
    host.querySelector('[role="tabpanel"]')?.appendChild(result);
    await act(async () => result.click());
    result.remove();
    await settle(260);
    expect(dialogOf(host)).toBeNull();
    await back();
    expect(host.querySelector<HTMLInputElement>('input[type="search"]')?.value).toBe('plages');
    expect(host.querySelector('[data-search-tab="people"]')?.getAttribute('aria-selected')).toBe('true');
  });
});

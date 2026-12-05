import { QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { appQueryClient } from '@/lib/api/query-client';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadGlobalSearchCatalog } from '@/lib/i18n-global-search-catalog';
import { sessionStore, type AuthenticatedSession } from '@/lib/api/session';
import { recentSearchesKey, readRecentSearches, writeRecentSearches } from '@/lib/search/recent-searches';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import GlobalSearchScreen from './global-search-screen';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();
const noop = () => undefined;
const ME = 'u-moi';
const signedInAs = (id: string) =>
  sessionStore.setState({
    session: { status: 'authenticated', token: 'jwt', sessionToken: 's', expiresAt: Number.MAX_SAFE_INTEGER, user: { id, username: id, displayName: id } } as unknown as AuthenticatedSession,
  });

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadInterfaceCatalog('fr'), loadGlobalSearchCatalog('fr')]);
  signedInAs(ME);
});

afterEach(() => {
  mounter.unmountAll();
  localStorage.removeItem(recentSearchesKey(ME));
  localStorage.removeItem(recentSearchesKey('u-autre'));
  signedInAs(ME);
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  sessionStore.setState({ session: { status: 'anonymous' } });
  await releaseHappyDomIfRegistered();
});

const screen = (initialQuery: string, initialTab: string | null, onClose: () => void = noop) => (
  <QueryClientProvider client={appQueryClient}>
    <GlobalSearchScreen initialQuery={initialQuery} initialTab={initialTab} onClose={onClose} />
  </QueryClientProvider>
);

const field = (host: ParentNode) => host.querySelector<HTMLInputElement>('input[type="search"]');

describe('la recherche générale se ferme et s’efface comme sur iOS', () => {
  test('une seule croix d’effacement : celle du navigateur est neutralisée', async () => {
    const host = await mounter.mount(screen('', null));
    expect(field(host)?.className).toContain('[&::-webkit-search-cancel-button]:appearance-none');
  });

  test('la saisie se lit à l’événement input, convention du dépôt', async () => {
    const host = await mounter.mount(screen('', null));
    mounter.type(host, 'input[type="search"]', 'l');
    expect(field(host)?.value).toBe('l');
  });

  test('la fermeture est un ✕ en verre du kit, nommé « Fermer »', async () => {
    let closed = 0;
    const host = await mounter.mount(screen('', null, () => (closed += 1)));
    const close = host.querySelector<HTMLButtonElement>('[data-global-search-close]');
    expect(close?.getAttribute('aria-label')).toBe('Fermer');
    expect(close?.hasAttribute('data-kit-btn-glass')).toBe(true);
    await mounter.click(close ?? null);
    expect(closed).toBe(1);
  });
});

describe('les recherches récentes', () => {
  test('mémoire vide : la phrase d’aide reste', async () => {
    const host = await mounter.mount(screen('', null));
    expect(host.querySelector('[data-search-state="hint"]')).not.toBeNull();
    expect(host.querySelector('[data-search-recent]')).toBeNull();
  });

  test('sous deux caractères, la mémoire se montre, une rangée relance la recherche', async () => {
    writeRecentSearches(ME, ['lina', 'deploiement']);
    const host = await mounter.mount(screen('', null));
    expect(host.querySelector('[data-search-recent]')?.textContent).toContain('Recherches récentes');
    const rows = [...host.querySelectorAll<HTMLButtonElement>('[data-search-recent-query]')];
    expect(rows.map((row) => row.textContent)).toEqual(['lina', 'deploiement']);
    await mounter.click(rows[1] ?? null);
    expect(field(host)?.value).toBe('deploiement');
  });

  test('on en retire une, ou toutes', async () => {
    writeRecentSearches(ME, ['lina', 'deploiement']);
    const host = await mounter.mount(screen('', null));
    await mounter.click(host.querySelector<HTMLButtonElement>('[aria-label="Retirer de l’historique, lina"]'));
    expect(readRecentSearches(ME)).toEqual(['deploiement']);
    expect(host.querySelectorAll('[data-search-recent-query]').length).toBe(1);
    await mounter.click(host.querySelector<HTMLButtonElement>('[data-search-recent-clear]'));
    expect(readRecentSearches(ME)).toEqual([]);
    expect(host.querySelector('[data-search-state="hint"]')).not.toBeNull();
  });

  test('un autre compte de l’appareil ne voit pas ce que j’ai cherché', async () => {
    writeRecentSearches(ME, ['projet secret']);
    signedInAs('u-autre');
    const host = await mounter.mount(screen('', null));
    expect(host.querySelector('[data-search-recent]')).toBeNull();
    expect(host.querySelector('[data-search-state="hint"]')).not.toBeNull();
  });

  test('Entrée mémorise la requête validée', async () => {
    const host = await mounter.mount(screen('kwame', 'people'));
    await act(async () => {
      field(host)?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(readRecentSearches(ME)).toEqual(['kwame']);
  });
});

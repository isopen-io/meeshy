import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { MY_PROFILE_QUERY_KEY } from '@/lib/api/me-keys';
import { appQueryClient } from '@/lib/api/query-client';
import { SPLIT_QUERY } from '@/lib/view/split-query';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import ProfileScreen from './profile';

/**
 * **MES TROIS FACES CÔTE À CÔTE SUR GRAND ÉCRAN** (#19345, `Web-Moi.jpg`) — au seuil, Vitrine, Liens et Actions ;
 * en dessous, la fiche du téléphone. Franchir le seuil ne remonte pas la Vitrine, ne relit pas mon profil et
 * n'écrit rien dans l'adresse.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
type Listener = () => void;
const media = { wide: false, listeners: new Set<Listener>() };
let originalMatchMedia: typeof window.matchMedia;

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/me' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([import('./profile-wide-columns'), import('@/components/me-device-sections')]);
  originalMatchMedia = window.matchMedia;
  window.matchMedia = ((query: string) => ({
    get matches() {
      return query === SPLIT_QUERY && media.wide;
    },
    media: query,
    addEventListener: (_: string, listener: Listener) => void media.listeners.add(listener),
    removeEventListener: (_: string, listener: Listener) => void media.listeners.delete(listener),
  })) as unknown as typeof window.matchMedia;
});

afterAll(async () => {
  window.matchMedia = originalMatchMedia;
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let mounted: { readonly container: HTMLDivElement; readonly root: Root } | null = null;

afterEach(() => {
  act(() => mounted?.root.unmount());
  mounted?.container.remove();
  mounted = null;
  appQueryClient.clear();
  media.listeners.clear();
  media.wide = false;
});

const settle = async (): Promise<void> => {
  for (let round = 0; round < 3 || (appQueryClient.isFetching() > 0 && round < 200); round += 1) {
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 5))));
  }
};

async function mountAt(wide: boolean): Promise<HTMLDivElement> {
  media.wide = wide;
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted = { container, root };
  await act(async () => {
    root.render(
      <QueryClientProvider client={appQueryClient}>
        <ProfileScreen />
      </QueryClientProvider>,
    );
  });
  await settle();
  return container;
}

async function resize(wide: boolean): Promise<void> {
  media.wide = wide;
  act(() => media.listeners.forEach((listener) => listener()));
  await settle();
}

const faces = (el: Element) => [...el.querySelectorAll('[data-me-face]')].map((node) => node.getAttribute('data-me-face'));

describe('ma fiche au large', () => {
  test('trois faces nommées, chacune avec ses sections, rien en double', async () => {
    const el = await mountAt(true);
    expect(faces(el)).toEqual(['vitrine', 'liens', 'actions']);
    expect([...el.querySelectorAll('[data-me-face]')].map((node) => node.getAttribute('aria-label'))).toEqual(['Vitrine', 'Mes liens', 'Actions']);
    expect(el.querySelector('[data-me-face="liens"] [data-links-face]')).not.toBeNull();
    const saved = [...el.querySelectorAll('[data-profile-saved]')].map((node) => node.getAttribute('data-profile-saved'));
    expect(saved.length).toBeGreaterThan(0);
    expect(new Set(saved).size).toBe(saved.length);
    expect(el.querySelector('[data-me-face="actions"] [data-profile-saved]')).not.toBeNull();
  });

  test('sous le seuil : une colonne, mes contenus enregistrés à leur place', async () => {
    const el = await mountAt(false);
    expect(faces(el)).toEqual(['vitrine']);
    expect(el.querySelector('[data-links-face]')).toBeNull();
    expect(el.querySelector('[data-me-face="vitrine"] [data-profile-saved]')).not.toBeNull();
  });

  test('franchir le seuil garde le nœud de la Vitrine, l’onglet ouvert et l’adresse, sans relire mon profil', async () => {
    const el = await mountAt(false);
    act(() => el.querySelector<HTMLButtonElement>('[data-profile-tab="posts"]')?.click());
    await settle();
    const hero = el.querySelector('[data-profile-banner]');
    expect(hero).not.toBeNull();
    const reads = appQueryClient.getQueryState(MY_PROFILE_QUERY_KEY)?.dataUpdateCount;
    await resize(true);
    expect(faces(el)).toEqual(['vitrine', 'liens', 'actions']);
    expect(el.querySelector('[data-profile-banner]')).toBe(hero);
    expect(el.querySelector('[role="tab"][aria-selected="true"]')?.getAttribute('data-profile-tab')).toBe('posts');
    await resize(false);
    expect(faces(el)).toEqual(['vitrine']);
    expect(el.querySelector('[data-profile-banner]')).toBe(hero);
    expect(window.location.search).toBe('');
    expect(appQueryClient.getQueryState(MY_PROFILE_QUERY_KEY)?.dataUpdateCount).toBe(reads);
  });
});

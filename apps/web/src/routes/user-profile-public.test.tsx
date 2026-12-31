import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

import { apiDeps } from '@/lib/api/deps';
import type { HttpTransport } from '@/lib/api/http';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore } from '@/lib/api/session';
import { SPLIT_QUERY } from '@/lib/view/split-query';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { UserProfileView } from './user-profile';

/**
 * **LA PAGE PUBLIQUE SUR GRAND ÉCRAN** (#19169, `Web-Public.jpg`) — sans compte, au seuil : les publications à
 * gauche, un rail à droite (son lien, son QR, les raccourcis clavier). Sous le seuil, la fiche d'avant ; et la
 * fiche d'un lecteur connecté ne change à aucune largeur (décision #18845 ouverte).
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
let wide = false;

/* La source des fixtures est toujours « connectée » : une visite sans compte se rejoue sur la fiche déjà en cache,
   source réelle et réseau muet — un visiteur qui relit la page. */
const deps = apiDeps as { source: typeof apiDeps.source; transport: HttpTransport };
const FIXTURES = { source: apiDeps.source, transport: apiDeps.transport };
let originalMatchMedia: typeof window.matchMedia;

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/u/kwame-mensah' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await import('./user-profile-public-rail');
  originalMatchMedia = window.matchMedia;
  window.matchMedia = ((query: string) => ({ matches: query === SPLIT_QUERY && wide, media: query, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia;
});

beforeEach(() => sessionStore.getState().clearSession());

afterAll(async () => {
  window.matchMedia = originalMatchMedia;
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let mounted: { readonly container: HTMLDivElement; readonly root: Root } | null = null;

afterEach(() => {
  unmount();
  Object.assign(deps, FIXTURES);
  appQueryClient.clear();
  sessionStore.getState().clearSession();
  wide = false;
});

const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 15))));

function unmount(): void {
  act(() => mounted?.root.unmount());
  mounted?.container.remove();
  mounted = null;
}

async function mountAsVisitor(): Promise<HTMLDivElement> {
  await mountPage();
  unmount();
  deps.source = 'gateway';
  deps.transport = { request: () => new Promise<never>(() => undefined) } as unknown as HttpTransport;
  return mountPage();
}

async function mountPage(): Promise<HTMLDivElement> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted = { container, root };
  await act(async () => {
    root.render(
      <QueryClientProvider client={appQueryClient}>
        <UserProfileView username="kwame-mensah" />
      </QueryClientProvider>,
    );
  });
  await settle();
  await settle();
  await settle();
  return container;
}

const pressKey = (key: string, init: KeyboardEventInit = {}, target: EventTarget = document.body) =>
  act(() => void target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })));

describe('la page publique d’une personne, sans compte', () => {
  test('au seuil : deux colonnes, son lien, son QR et la légende des raccourcis', async () => {
    wide = true;
    const el = await mountAsVisitor();
    expect(el.querySelector('[data-profile-columns="public"]')).not.toBeNull();
    const rail = el.querySelector('[data-profile-public-rail]');
    expect(rail?.querySelector('[data-profile-card-copy]')).not.toBeNull();
    expect(rail?.querySelector('[data-profile-card-qr]')).not.toBeNull();
  });

  test('sous le seuil : aucun rail, les publications restent', async () => {
    const el = await mountAsVisitor();
    expect(el.querySelector('[data-profile-public-rail]')).toBeNull();
    expect(el.querySelector('[data-profile-posts-section]')).not.toBeNull();
  });

  test('C presse « Copier son lien » ; une touche modifiée ou tapée dans un champ ne fait rien', async () => {
    wide = true;
    const el = await mountAsVisitor();
    let copied = 0;
    el.querySelector('[data-profile-card-copy]')?.addEventListener('click', () => (copied += 1));
    const field = document.createElement('input');
    el.appendChild(field);
    pressKey('c', { metaKey: true });
    pressKey('c', {}, field);
    expect(copied).toBe(0);
    pressKey('c');
    expect(copied).toBe(1);
    await settle();
  });

  test('J puis K parcourent ses publications au clavier', async () => {
    wide = true;
    const el = await mountAsVisitor();
    const cards = [...el.querySelectorAll<HTMLElement>('[data-profile-posts] [data-feed-card-id]')];
    expect(cards.length).toBeGreaterThan(1);
    pressKey('j');
    expect(document.activeElement).toBe(cards[0] as HTMLElement);
    pressKey('j');
    expect(document.activeElement).toBe(cards[1] as HTMLElement);
    pressKey('k');
    expect(document.activeElement).toBe(cards[0] as HTMLElement);
  });
});

test('un lecteur connecté garde la colonne unique et le sélecteur, à toute largeur (#18845)', async () => {
  wide = true;
  sessionStore.getState().establish({ user: { id: 'u-lecteur', username: 'lecteur', displayName: 'Lecteur' }, token: 't', sessionToken: 's', expiresIn: 3600 });
  const el = await mountPage();
  expect(el.querySelector('[data-profile-columns="public"]')).toBeNull();
  expect(el.querySelector('[data-profile-public-rail]')).toBeNull();
  expect(el.querySelector('[data-profile-faces-bar]')).not.toBeNull();
});

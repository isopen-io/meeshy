import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { resetFixtureFriendsForTests } from '@/lib/api/fixtures-friends';
import { performRespondToRequest } from '@/lib/api/friend-actions';
import {
  FRIENDS_QUERY_PREFIX,
  flattenFriendRequests,
  friendRequestsQueryKey,
  type FriendRequestRecord,
  type FriendRequestsData,
} from '@/lib/api/friend-requests';
import type { HttpTransport } from '@/lib/api/http';
import { appQueryClient } from '@/lib/api/query-client';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';

import { FriendsDoor, friendsDoorLabel } from './friends-door';

/**
 * **LA PORTE « AMIS » PORTE LES DEMANDES REÇUES** (#21315) — la pastille que
 * le barreau « Découvrir » de l'échelle portait (#6321), relogée.
 *
 * Le nombre vient du panier `received` de `friend-requests.ts`. Le témoin qui
 * compte ne pose pas le cache à la main : il REFUSE une demande par le geste
 * de l'écran (`performRespondToRequest`), et c'est la pastille qui doit baisser
 * avant la réponse. Une porte qui lirait une seconde requête resterait à 3.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadInterfaceCatalog('fr'), loadInterfaceCatalog('en')]);
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let container: HTMLDivElement;
let root: Root;

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  appQueryClient.removeQueries({ queryKey: FRIENDS_QUERY_PREFIX });
  resetFixtureFriendsForTests();
});

function monter(): void {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(<FriendsDoor language="fr" />);
  });
}

const porte = () => container.querySelector('a[data-friends-door]');
const pastille = () => porte()?.querySelector('[data-unread]') ?? null;

async function attendre(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 100 && !condition(); i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
}

const gesteDeps = {
  source: 'fixtures' as const,
  transport: { request: async () => ({ ok: false, status: 0, error: 'jamais appelé' }) } as unknown as HttpTransport,
  queryClient: appQueryClient,
  isOnline: () => true,
  viewerId: () => 'u-viewer',
};

const recues = (): readonly FriendRequestRecord[] =>
  flattenFriendRequests(appQueryClient.getQueryData<FriendRequestsData>(friendRequestsQueryKey('received')));

describe('la porte « Amis » des en-têtes', () => {
  test('elle mène à la vue Amis, cible 44, et se nomme « Amis » sans demande', () => {
    expect(friendsDoorLabel('fr', 0)).toBe('Amis');
    expect(friendsDoorLabel('en', 0)).toBe('Friends');
    monter();
    expect(porte()?.getAttribute('href')).toBe('/discover');
    expect(porte()?.className).toContain('size-11');
  });

  test('trois demandes reçues servies : « 3 » en pastille de coin, et le nom le dit une fois', async () => {
    monter();
    await attendre(() => pastille() !== null);

    expect(pastille()?.getAttribute('data-unread')).toBe('3');
    expect(pastille()?.textContent).toBe('3');
    expect(pastille()?.getAttribute('aria-hidden')).toBe('true');
    expect(pastille()?.getAttribute('data-badge-pose')).toBe('door');
    expect(porte()?.getAttribute('aria-label')).toBe('Amis, 3 demandes reçues');
  });

  test('refuser une demande par le geste de l’écran : la pastille baisse AU GESTE, et se tait à zéro', async () => {
    monter();
    await attendre(() => pastille() !== null);

    const [premiere] = recues();
    let issue: Promise<unknown> = Promise.resolve();
    act(() => {
      issue = performRespondToRequest({ request: premiere as FriendRequestRecord, action: 'reject', deps: gesteDeps });
    });
    await attendre(() => pastille()?.getAttribute('data-unread') === '2');
    expect(pastille()?.getAttribute('data-unread')).toBe('2');
    expect(porte()?.getAttribute('aria-label')).toBe('Amis, 2 demandes reçues');
    await act(async () => {
      await issue;
    });

    for (const demande of recues()) {
      await act(async () => {
        await performRespondToRequest({ request: demande, action: 'accept', deps: gesteDeps });
      });
    }
    await attendre(() => pastille() === null);
    expect(pastille()).toBeNull();
    expect(porte()?.getAttribute('aria-label')).toBe('Amis');
  });

  test('une page pleine et un curseur restant : « 99+ », jamais un nombre exact qu’on n’a pas lu', async () => {
    monter();
    await attendre(() => pastille() !== null);

    const [modele] = recues();
    const cent = Array.from({ length: 100 }, (_, i) => ({ ...(modele as FriendRequestRecord), id: `f-${i}` }));
    act(() => {
      appQueryClient.setQueryData<FriendRequestsData>(friendRequestsQueryKey('received'), { pages: [{ requests: cent, nextCursor: 'suite' }], pageParams: [null] });
    });
    await attendre(() => pastille()?.textContent === '99+');

    expect(pastille()?.textContent).toBe('99+');
    expect(porte()?.getAttribute('aria-label')).toBe('Amis, 99+ demandes reçues');
    expect(friendsDoorLabel('fr', 1)).toBe('Amis, 1 demande reçue');
  });
});

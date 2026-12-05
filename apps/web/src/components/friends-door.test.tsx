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
import { ENGAGEMENT_PROGRESS_QUERY_KEY } from '@/lib/api/game-state-order';
import { appQueryClient } from '@/lib/api/query-client';
import { gamePrefs } from '@/lib/game/preferences';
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
  appQueryClient.removeQueries({ queryKey: ENGAGEMENT_PROGRESS_QUERY_KEY });
  gamePrefs.set({ hidden: false });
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
const flamme = () => porte()?.querySelector('[data-friends-play]') ?? null;

type Duo = { readonly status: string; readonly role: 'inviter' | 'invitee' | null; readonly progress: { readonly mineDone: boolean } | null };

function servirDuo(duo: Duo): void {
  act(() => {
    appQueryClient.setQueryData(ENGAGEMENT_PROGRESS_QUERY_KEY, { game: { duo } });
  });
}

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

/**
 * **LA PORTE « AMIS » PORTE AUSSI LE JEU ENTRE AMIS** (#21586) — l'invitation en
 * duo qui attend MA réponse entre dans le chiffre ; le duo en cours dont ma part
 * reste à faire se signale d'une flamme SANS chiffre. Les deux se lisent dans le
 * cache du bloc `game` (aucune requête), et « Jeu masqué » les retire sans
 * toucher aux demandes.
 */
describe('la porte « Amis » et le jeu entre amis', () => {
  test('une invitation en duo à accepter s’ajoute aux trois demandes : « 4 », et le nom dit les deux', async () => {
    monter();
    await attendre(() => pastille() !== null);
    servirDuo({ status: 'invited', role: 'invitee', progress: null });
    await attendre(() => pastille()?.getAttribute('data-unread') === '4');

    expect(pastille()?.getAttribute('data-unread')).toBe('4');
    expect(flamme()).toBeNull();
    expect(porte()?.getAttribute('aria-label')).toBe('Amis, 3 demandes reçues, une invitation en duo');
  });

  test('un duo en cours dont ma part reste à faire : une flamme sans chiffre, décorative, que le nom dit', async () => {
    monter();
    await attendre(() => pastille() !== null);
    servirDuo({ status: 'active', role: 'inviter', progress: { mineDone: false } });
    await attendre(() => flamme() !== null);

    expect(flamme()?.getAttribute('aria-hidden')).toBe('true');
    expect(flamme()?.textContent).toBe('');
    expect(pastille()?.getAttribute('data-unread')).toBe('3');
    expect(porte()?.getAttribute('aria-label')).toBe('Amis, 3 demandes reçues, ton duo t’attend');
  });

  test('ma part faite : plus de flamme', async () => {
    monter();
    await attendre(() => pastille() !== null);
    servirDuo({ status: 'active', role: 'inviter', progress: { mineDone: true } });

    expect(flamme()).toBeNull();
    expect(porte()?.getAttribute('aria-label')).toBe('Amis, 3 demandes reçues');
  });

  test('« Jeu masqué » retire l’invitation et la flamme, jamais les demandes', async () => {
    monter();
    await attendre(() => pastille() !== null);
    servirDuo({ status: 'invited', role: 'invitee', progress: null });
    await attendre(() => pastille()?.getAttribute('data-unread') === '4');
    act(() => {
      gamePrefs.set({ hidden: true });
    });
    await attendre(() => pastille()?.getAttribute('data-unread') === '3');

    expect(pastille()?.getAttribute('data-unread')).toBe('3');
    expect(porte()?.getAttribute('aria-label')).toBe('Amis, 3 demandes reçues');
  });

  test('le nom se compose sans demande, et dans la langue de l’interface', () => {
    expect(friendsDoorLabel('fr', 0, { duoInvitation: true, play: false })).toBe('Amis, une invitation en duo');
    expect(friendsDoorLabel('en', 2, { duoInvitation: false, play: true })).toBe('Friends, 2 requests received, your duo is waiting');
  });
});

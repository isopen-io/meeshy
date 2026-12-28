import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { fixtureFriendSuggestions, resetFixtureFriendSuggestionsForTests } from '@/lib/api/fixtures-friend-suggestions';
import { resetFixtureFriendsForTests } from '@/lib/api/fixtures-friends';
import { BLOCKED_USERS_QUERY_KEY, type BlockedData } from '@/lib/api/blocks';
import { FRIENDS_QUERY_PREFIX, friendRequestsQueryKey, type FriendRequestsData } from '@/lib/api/friend-requests';
import { FRIEND_SUGGESTIONS_QUERY_KEY, type FriendSuggestionsResponse } from '@/lib/api/friend-suggestions';
import { appQueryClient } from '@/lib/api/query-client';
import { RELATION_LINKS_QUERY_KEY, decodeRelationLink, type RelationLink } from '@/lib/api/relations';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';

import FriendSuggestionsBand, { BAND_CARDS_MAX } from './friend-suggestions-band';

/**
 * LA BANDE CÂBLÉE (#21316) — sur le port de recette : les suggestions servies
 * se peignent, « Ajouter » passe « En attente » AU GESTE (le panier des
 * envoyées, la même entrée que la vue Amis), écarter retire la carte, et une
 * journée sans suggestion ne peint rien.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let container: HTMLDivElement;
let root: Root;
let announced: string[] = [];

afterEach(async () => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  act(() => {
    root.unmount();
  });
  container.remove();
  appQueryClient.removeQueries({ queryKey: FRIENDS_QUERY_PREFIX });
  resetFixtureFriendsForTests();
  resetFixtureFriendSuggestionsForTests();
});

function monter(): void {
  announced = [];
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(<FriendSuggestionsBand language="fr" announce={(text) => void announced.push(text)} />);
  });
}

async function attendre(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 100 && !condition(); i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
}

const cartes = () => [...container.querySelectorAll('[data-suggestion]')].map((el) => el.getAttribute('data-suggestion'));
const carte = (id: string) => container.querySelector(`[data-suggestion="${id}"]`);

describe('la bande des suggestions, sur le port', () => {
  test('une file de cent personnes : la bande montre les premières, « Voir tout » ouvre le reste (#26118)', async () => {
    const served = fixtureFriendSuggestions();
    const [modele] = served.suggestions;
    const cent = Array.from({ length: 100 }, (_, i) => ({ ...(modele as (typeof served.suggestions)[number]), id: `u-${i}`, username: `u${i}` }));
    appQueryClient.setQueryData<FriendSuggestionsResponse>(FRIEND_SUGGESTIONS_QUERY_KEY, { ...served, suggestions: cent });
    monter();
    await attendre(() => cartes().length > 0);

    expect(cartes()).toEqual(cent.slice(0, BAND_CARDS_MAX).map((person) => person.id));
    expect(container.querySelector('[data-suggestions-see-all]')).not.toBeNull();
  });

  test('les suggestions servies se peignent, chacune avec sa raison la plus forte', async () => {
    monter();
    await attendre(() => cartes().length > 0);
    expect(cartes()).toEqual(['u-selma', 'u-tiago', 'u-nora']);
    expect(carte('u-selma')?.querySelector('[data-suggestion-reason]')?.textContent).toBe('3 amis en commun');
    expect(carte('u-nora')?.querySelector('[data-suggestion-reason]')?.textContent).toBe('Dans les contacts de 2 amis');
  });

  test('« Ajouter » passe « En attente » au geste, et l’annonce suit', async () => {
    monter();
    await attendre(() => cartes().length > 0);
    await attendre(() => carte('u-selma')?.getAttribute('data-relationship') === 'none');
    await act(async () => {
      (carte('u-selma')?.querySelector('[data-connection="none"]') as HTMLButtonElement).click();
    });
    await attendre(() => carte('u-selma')?.getAttribute('data-relationship') === 'pendingSent');
    expect(carte('u-selma')?.getAttribute('data-relationship')).toBe('pendingSent');
    expect(carte('u-selma')?.textContent).toContain('En attente');
    await attendre(() => announced.length > 0);
    expect(announced).toEqual(['Demande envoyée']);
    expect(cartes()).toEqual(['u-selma', 'u-tiago', 'u-nora']);
  });

  test('écarter retire la carte au geste', async () => {
    monter();
    await attendre(() => cartes().length > 0);
    await act(async () => {
      (carte('u-tiago')?.querySelector('[data-suggestion-dismiss]') as HTMLButtonElement).click();
    });
    await attendre(() => cartes().length === 2);
    expect(cartes()).toEqual(['u-selma', 'u-nora']);
    await attendre(() => announced.length > 0);
    expect(announced).toEqual(['Suggestion écartée']);
  });

  /**
   * Une reconnexion relit les demandes et les cercles, jamais les suggestions (#26647) : la bande suit les deux. La
   * passerelle ne propose ni qui m'a écrit, ni qui m'est déjà lié d'au moins Connaissance, ni qui est bloqué.
   */
  test('qui m’a écrit la première, m’est désormais liée ou est bloquée quitte la bande sans relire les suggestions', async () => {
    monter();
    await attendre(() => cartes().length === 3);
    const servies = appQueryClient.getQueryState(FRIEND_SUGGESTIONS_QUERY_KEY)?.dataUpdatedAt;
    const lien = (userId: string, effectiveLevel: string) => decodeRelationLink({ userId, effectiveLevel, grantedByMe: effectiveLevel, since: null, progress: {}, eligibleFor: null }) as RelationLink;

    act(() => {
      appQueryClient.setQueryData<FriendRequestsData>(friendRequestsQueryKey('received'), {
        pages: [{ requests: [{ id: 'f-selma', senderId: 'u-selma', receiverId: 'u-moi', status: 'pending', message: null, createdAt: '2026-12-28T10:00:00.000Z', sender: null, receiver: null }], nextCursor: null }],
        pageParams: [null],
      });
    });
    await attendre(() => cartes().length === 2);
    expect(cartes()).toEqual(['u-tiago', 'u-nora']);

    act(() => {
      appQueryClient.setQueryData(RELATION_LINKS_QUERY_KEY, [lien('u-ailleurs', 'FRIEND'), lien('u-tiago', 'ACQUAINTANCE')]);
    });
    await attendre(() => cartes().length === 1);
    expect(cartes()).toEqual(['u-nora']);

    act(() => {
      appQueryClient.setQueryData<BlockedData>(BLOCKED_USERS_QUERY_KEY, { pages: [{ users: [{ id: 'u-nora', username: 'nora', displayName: null, avatar: null }], nextCursor: null }], pageParams: [null] });
    });
    await attendre(() => cartes().length === 0);
    expect(cartes()).toEqual([]);
    expect(appQueryClient.getQueryState(FRIEND_SUGGESTIONS_QUERY_KEY)?.dataUpdatedAt).toBe(servies);
  });

  test('aucune suggestion aujourd’hui : la bande n’existe pas', async () => {
    appQueryClient.setQueryData<FriendSuggestionsResponse>(FRIEND_SUGGESTIONS_QUERY_KEY, { day: '2026-12-02', dailyLimit: 1, refreshesAt: '2026-12-03T00:00:00.000Z', suggestions: [] });
    monter();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(container.querySelector('[data-friend-suggestions]')).toBeNull();
  });
});

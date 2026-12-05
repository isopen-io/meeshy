import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { UserPresenceStatus } from '@meeshy/shared/utils/user-presence';

import { resetFixtureFriendsForTests } from '@/lib/api/fixtures-friends';
import { FRIENDS_QUERY_PREFIX, friendRequestsQueryKey, type FriendRequestsData, type PersonSummary } from '@/lib/api/friend-requests';
import { VIEWER_ID } from '@/lib/api/fixtures-viewer-id';
import { appQueryClient } from '@/lib/api/query-client';
import type { MyFriend } from '@/lib/discover/my-friends';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';
import { loadMyFriendsCatalog } from '@/lib/i18n-my-friends-catalog';
import { createRouter, navigate } from '@/lib/router';
import { typeInto } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { MyFriendsBody, type MyFriendsBodyProps } from './my-friends';
import { stubOnline } from '../test-support/navigator-online';
import type { RendreGlobal } from '../test-support/global-patch';

let rendreOnline: RendreGlobal | undefined;

/**
 * « MES AMIS » (#21589) — les états dessinés de l'écran (chargement, erreur,
 * hors ligne, vide, sans réponse, la liste), ce que chaque ligne dit à la voix,
 * puis l'écran monté sur le port de recette : la liste, la recherche, le profil
 * au toucher, et le cache qui reste hors ligne.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadInterfaceCatalog('fr'), loadInterfaceCatalog('ar'), loadMyFriendsCatalog('fr'), loadMyFriendsCatalog('ar'), loadCirclesCatalog('fr')]);
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const noop = () => undefined;
const person = (id: string, displayName: string): PersonSummary => ({ id, username: id.replace('u-', ''), displayName, avatar: null });
const lina: MyFriend = { person: person('u-lina', 'Lina Haddad'), level: 'CLOSE' };
const bruno: MyFriend = { person: person('u-bruno', 'Bruno'), level: null };

const render = (overrides: Partial<MyFriendsBodyProps> = {}): string =>
  renderToStaticMarkup(
    <MyFriendsBody
      language="fr"
      body="list"
      friends={[lina, bruno]}
      presences={['online', 'offline'] satisfies UserPresenceStatus[]}
      query=""
      searching={false}
      onRetry={noop}
      onOpen={noop}
      onWrite={noop}
      writingId={null}
      renameLabel="Renommer"
      onRename={noop}
      {...overrides}
    />,
  );

describe('les états dessinés', () => {
  test('chargement : des rangées fantômes, muettes à la voix', () => {
    const html = render({ body: 'loading' });
    expect(html).toContain('data-my-friends-skeleton');
    expect(html).toMatch(/data-my-friends-skeleton[^>]*aria-hidden="true"|aria-hidden="true"[^>]*data-my-friends-skeleton/);
    expect(html).not.toContain('data-my-friend=');
  });

  test('erreur à cache vide : une alerte et « Réessayer »', () => {
    const html = render({ body: 'error' });
    expect(html).toContain('role="alert"');
    expect(html).toContain('Cette liste n’a pas pu être chargée');
    expect(html).toContain('Réessayer');
  });

  test('hors ligne à cache froid : ce qui se passera au retour du réseau, et « Réessayer »', () => {
    const html = render({ body: 'offline' });
    expect(html).toContain('Hors ligne');
    expect(html).toContain('La liste se chargera dès le retour du réseau.');
    expect(html).toContain('Réessayer');
  });

  test('vide : une phrase et une sortie vers la vue Amis', () => {
    const html = render({ body: 'empty', friends: [] });
    expect(html).toContain('Pas encore d’amis sur Meeshy');
    expect(html).toContain('Trouver des amis');
  });

  test('aucun ami ne répond à la recherche : la phrase le dit avec la saisie', () => {
    const html = render({ body: 'noMatch', friends: [], query: 'zz' });
    expect(html).toContain('Aucun ami ne répond à « zz »');
  });
});

describe('la liste « Sur Meeshy »', () => {
  test('une seule section, titrée et comptée, une liste nommée, une ligne par ami ; aucun rail', () => {
    const html = render();
    expect(html).toContain('data-my-friends-section="on-meeshy"');
    expect(html).toMatch(/<ul[^>]*data-my-friends-list[^>]*aria-label="Sur Meeshy"/);
    expect([...html.matchAll(/data-my-friend="([^"]+)"/g)].map((m) => m[1])).toEqual(['u-lina', 'u-bruno']);
    expect(html).not.toContain('data-kit-chip-row');
    expect(html).not.toContain('role="tablist"');
  });

  test('la ligne dit le nom, le niveau du lien et la présence, et ouvre le profil', () => {
    const html = render();
    expect(html).toContain('aria-label="Lina Haddad, Proche, en ligne, @lina"');
    expect(html).toContain('aria-label="Bruno, @bruno"');
    expect(html).toContain('data-level="CLOSE"');
    expect(html).toContain('data-presence-word="online"');
    expect(html).toContain('data-presence="online"');
  });

  test('« Écrire » est un bouton nommé par la personne', () => {
    const html = render();
    expect(html).toContain('aria-label="Écrire à Lina Haddad"');
    expect(html).toContain('data-my-friend-write="u-bruno"');
  });

  test('pendant l’ouverture de sa conversation, « Écrire » de cette ligne seule montre l’attente', () => {
    const html = render({ writingId: 'u-lina' });
    const lina = html.match(/<button[^>]*data-my-friend-write="u-lina"[^>]*>[\s\S]*?<\/button>/)?.[0] ?? '';
    const bruno = html.match(/<button[^>]*data-my-friend-write="u-bruno"[^>]*>[\s\S]*?<\/button>/)?.[0] ?? '';
    expect(lina).toContain('aria-busy="true"');
    expect(lina).toContain('data-kit-progress-ring');
    expect(bruno).not.toContain('aria-busy');
    expect(bruno).not.toContain('data-kit-progress-ring');
  });

  test('chaque ligne offre « Renommer », nommé, sans contrôle de plus au repos', () => {
    const html = render();
    expect(html.match(/<button[^>]*data-kit-person-action[^>]*aria-label="Renommer"/g)?.length).toBe(2);
  });

  test('sans le catalogue des cercles, pas de « Renommer »', () => {
    expect(render({ renameLabel: null })).not.toContain('aria-label="Renommer"');
  });

  test('en arabe, les mots viennent du catalogue arabe', () => {
    const html = render({ language: 'ar' });
    expect(html).toContain('aria-label="على Meeshy"');
    expect(html).toContain('متصل الآن');
  });
});

let container: HTMLDivElement;
let root: Root;

afterEach(() => {
  if (root !== undefined) {
    act(() => {
      root.unmount();
    });
    container.remove();
  }
  appQueryClient.removeQueries({ queryKey: FRIENDS_QUERY_PREFIX });
  resetFixtureFriendsForTests();
  rendreOnline?.();
  rendreOnline = undefined;
});

async function attendre(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 150 && !condition(); i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
}

async function ouvrir(address: string): Promise<void> {
  const { Router } = createRouter({ myFriends: { pattern: '/discover/friends', screen: () => import('./my-friends') } }, () => <p>absent</p>);
  navigate(address, true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(<Router wrap={(children) => children} skeleton={null} />);
  });
  await attendre(() => container.querySelector('[data-my-friends]') !== null);
}

const friendIds = () => [...container.querySelectorAll('[data-my-friend]')].map((el) => el.getAttribute('data-my-friend'));

describe('l’écran monté', () => {
  test('le titre « Mes amis », un retour vers la vue Amis, et les amis acceptés du port', async () => {
    await ouvrir('/discover/friends');
    await attendre(() => friendIds().length > 0);
    expect(container.querySelector('h1')?.textContent).toBe('Mes amis');
    expect(container.querySelector('[data-discover-back]')?.getAttribute('href')).toBe('/discover');
    expect(friendIds()).toEqual(['u-bruno']);
  });

  test('la recherche filtre sur place, et le dit quand rien ne répond', async () => {
    await ouvrir('/discover/friends');
    await attendre(() => friendIds().length > 0);
    const field = container.querySelector('[data-discover-search]') as HTMLInputElement;
    expect(field.getAttribute('aria-label')).toBe('Rechercher parmi mes amis');
    typeInto(field, 'zzz');
    await attendre(() => container.querySelector('[data-my-friends="noMatch"]') !== null);
    expect(friendIds()).toEqual([]);
    expect(container.textContent).toContain('Aucun ami ne répond à « zzz »');
  });

  test('toucher la ligne ouvre le profil de l’ami', async () => {
    await ouvrir('/discover/friends');
    await attendre(() => friendIds().length > 0);
    await act(async () => {
      (container.querySelector('[data-my-friend="u-bruno"] [data-kit-person-hit]') as HTMLButtonElement).click();
    });
    expect(window.location.pathname).toBe('/u/bruno.laurent');
  });

  test('« Renommer » ouvre le dialogue de renommage sur le nom affiché', async () => {
    await ouvrir('/discover/friends');
    await attendre(() => friendIds().length > 0);
    await act(async () => {
      (container.querySelector('[data-my-friend="u-bruno"] [data-kit-person-action][aria-label="Renommer"]') as HTMLButtonElement).click();
    });
    await attendre(() => document.querySelector('[data-contact-rename-dialog]') !== null);
    const field = document.querySelector<HTMLInputElement>('[data-contact-rename-dialog] input');
    expect(field?.value).toBe('Bruno Laurent');
  });

  test('hors ligne, le cache reste affiché et une note le dit', async () => {
    const cached: FriendRequestsData = {
      pages: [
        {
          requests: [
            {
              id: 'r-lina',
              senderId: 'u-lina',
              receiverId: VIEWER_ID,
              status: 'accepted',
              message: null,
              createdAt: '2026-12-01T10:00:00.000Z',
              sender: person('u-lina', 'Lina Haddad'),
              receiver: person(VIEWER_ID, 'Vous'),
            },
          ],
          nextCursor: null,
        },
      ],
      pageParams: [null],
    };
    appQueryClient.setQueryData<FriendRequestsData>(friendRequestsQueryKey('accepted'), cached);
    rendreOnline = stubOnline(false);
    await ouvrir('/discover/friends');
    await attendre(() => container.querySelector('[data-my-friends-stale]') !== null);
    expect(container.querySelector('[data-my-friends]')?.getAttribute('data-my-friends')).toBe('list');
    expect(container.querySelector('[data-my-friends-stale]')?.textContent).toContain('Hors ligne');
  });
});

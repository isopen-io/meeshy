import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { authorPostsQueryKey } from '@/lib/api/author-posts';
import { VIEWER_ID } from '@/lib/api/fixtures';
import { appQueryClient } from '@/lib/api/query-client';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import ProfileScreen from './profile';

/**
 * **SON PROFIL, PAR ONGLETS** (#6330) — l'essentiel d'un coup (bannière,
 * identité, ancienneté) puis Détails · Publications (#18593 : « Activité » fondue dans la fiche). Ce qui se
 * mesure ici est le CÂBLAGE de l'écran : les lois des sections sont dans
 * `profile.test.tsx`, celle des onglets dans `lib/profile/tabs.test.ts`.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/me' });
  /* LE TÉLÉPHONE : la largeur par défaut de happy-dom (1024) ouvre les trois colonnes, mesurées par `profile-wide.test.tsx`. */
  (window as Window & { readonly happyDOM?: { readonly setViewport: (viewport: { width: number; height: number }) => void } }).happyDOM?.setViewport({ width: 390, height: 844 });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let mounted: { readonly container: HTMLDivElement; readonly root: Root } | null = null;

afterEach(() => {
  act(() => mounted?.root.unmount());
  mounted?.container.remove();
  mounted = null;
  appQueryClient.clear();
});

const SETTLE_ROUNDS = 200;

/** Un tour, PUIS tant qu'une requête de l'écran est en vol (#10530 : la fiche
 * lit aussi le corpus des humeurs) — une réponse qui retombe après le dernier
 * tour est une mise à jour hors `act`. */
const settle = async (): Promise<void> => {
  for (let round = 0; round === 0 || appQueryClient.isFetching() > 0; round += 1) {
    if (round === SETTLE_ROUNDS) throw new Error('une requête de la fiche n’a jamais reçu sa réponse');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
};

async function mount(): Promise<HTMLDivElement> {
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
  await settle();
  return container;
}

const open = async (el: HTMLElement, tab: string) => {
  act(() => (el.querySelector(`[data-profile-tab="${tab}"]`) as HTMLButtonElement).click());
  await settle();
  await settle();
};

const selected = (el: Element) => el.querySelector('[role="tab"][aria-selected="true"]')?.getAttribute('data-profile-tab');

const followsIn = (first: Element | null | undefined, second: Element | null | undefined): boolean =>
  first !== null && first !== undefined && second !== null && second !== undefined && (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

describe('son profil se lit par onglets', () => {
  test('Détails, Publications — Détails ouvert d’abord ; « Activité » s’est fondue dans la fiche (#18593)', async () => {
    const el = await mount();
    expect([...el.querySelectorAll('[role="tab"]')].map((node) => node.getAttribute('data-profile-tab'))).toEqual(['details', 'posts']);
    expect(selected(el)).toBe('details');
  });

  test('l’ancienneté se lit en une ligne sous mon nom, au-dessus des onglets — plus de section « Membre depuis »', async () => {
    const el = await mount();
    const line = el.querySelector('[data-profile-membership]');
    expect(line?.textContent).toContain('Sur Meeshy depuis');
    expect(followsIn(line, el.querySelector('[role="tablist"]'))).toBe(true);
    expect(el.querySelector('#profile-member-since')).toBeNull();
    expect(el.querySelector('#profile-stats')).toBeNull();
  });

  test('« Voir comme… » se pose sur la bannière, plus dans une rangée sous l’ancienneté (#19342)', async () => {
    const el = await mount();
    expect(el.querySelector('[data-profile-banner] [data-profile-vitrine-entry]')).not.toBeNull();
    expect(el.querySelectorAll('[data-profile-vitrine-entry]').length).toBe(1);
  });

  test('mes publications s’aperçoivent dans la fiche, et « Tout voir » ouvre l’onglet Publications (#19342)', async () => {
    await import('./profile-vitrine-parts');
    const el = await mount();
    /* La fixture ne publie rien au nom du lecteur : sa première publication arrive ici. */
    expect(el.querySelector('[data-vitrine-publications]')).toBeNull();
    act(() => {
      appQueryClient.setQueryData(authorPostsQueryKey(VIEWER_ID), {
        pages: [{ posts: [{ id: 'mine-1', type: 'POST', createdAt: new Date().toISOString(), content: 'Bonjour' }], pagination: { hasMore: false, nextCursor: null } }],
        pageParams: [undefined],
      });
    });
    await settle();
    const all = el.querySelector<HTMLButtonElement>('[data-vitrine-publications-all]');
    expect(all).not.toBeNull();
    act(() => all?.click());
    await settle();
    expect(selected(el)).toBe('posts');
  });

  test('Détails porte la fiche en blocs, dans l’ordre d’iOS : cercles, identité, contact, langues, activité, contenus', async () => {
    const el = await mount();
    const panel = el.querySelector('[role="tabpanel"]');
    const order = ['#profile-circles', '#profile-identity', '#profile-contact', '#profile-languages', '#profile-activity', '#profile-saved-content'].map((id) =>
      panel?.querySelector(id)?.closest('section'),
    );
    expect(order.every((node) => node !== null && node !== undefined)).toBe(true);
    expect(order.slice(1).every((node, index) => followsIn(order[index], node))).toBe(true);
  });

  test('« Mon activité » : trois nombres qui disent Meeshy, puis Ma Légende', async () => {
    const el = await mount();
    const activity = el.querySelector('#profile-activity')?.closest('section');
    expect([...(activity?.querySelectorAll('[data-stat]') ?? [])].map((node) => node.getAttribute('data-stat'))).toEqual([
      'totalMessages',
      'totalConversations',
      'totalTranslations',
    ]);
    expect(activity?.querySelector('[data-profile-progression]')).not.toBeNull();
  });

  test('les demandes vivent dans « Mes cercles » : plus de rangée à part', async () => {
    const el = await mount();
    expect(el.querySelector('[data-profile-requests]')).toBeNull();
    expect(el.querySelectorAll('[data-profile-circle]')).toHaveLength(5);
  });

  test('Publications demande SES publications — par son identifiant de compte, jamais un pseudo', async () => {
    const el = await mount();
    await open(el, 'posts');
    expect(selected(el)).toBe('posts');
    expect(el.querySelector('[data-profile-posts]')).not.toBeNull();
    expect(appQueryClient.getQueryState(authorPostsQueryKey(VIEWER_ID))?.status).toBe('success');
    /* La fixture ne publie rien au nom du lecteur : l'état vide se DIT. */
    expect(el.querySelector('[data-profile-posts-empty]')).not.toBeNull();
    expect(el.querySelector('[data-profile-posts-empty] a[data-profile-posts-publish]')?.getAttribute('href')).toBe('/posts/new');
  });

  test('une ancienne adresse « ?tab=activity » retombe sur Détails, jamais sur un panneau vide', async () => {
    window.history.replaceState(null, '', '/me?tab=activity');
    const el = await mount();
    expect(selected(el)).toBe('details');
    window.history.replaceState(null, '', '/me');
  });

  test('« Modifier » ramène sur Détails, où vivent les champs qu’il ouvre', async () => {
    const el = await mount();
    await open(el, 'posts');
    act(() => (el.querySelector('[data-profile-edit]') as HTMLButtonElement).click());
    await settle();
    expect(selected(el)).toBe('details');
    expect(el.querySelector('[data-profile-save]')).not.toBeNull();
    expect(el.querySelectorAll('[role="tabpanel"] input').length).toBe(3);
    expect(el.querySelector('[role="tabpanel"] textarea')).not.toBeNull();
  });
});

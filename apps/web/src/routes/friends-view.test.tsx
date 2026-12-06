import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { resetFixtureFriendSuggestionsForTests } from '@/lib/api/fixtures-friend-suggestions';
import { resetFixtureFriendsForTests } from '@/lib/api/fixtures-friends';
import { FRIENDS_QUERY_PREFIX, friendRequestsQueryKey, type FriendRequestsData } from '@/lib/api/friend-requests';
import { FRIEND_SUGGESTIONS_QUERY_KEY, type FriendSuggestionsResponse } from '@/lib/api/friend-suggestions';
import { appQueryClient } from '@/lib/api/query-client';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadMyFriendsCatalog } from '@/lib/i18n-my-friends-catalog';
import { createRouter, navigate } from '@/lib/router';
import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import { typeInto } from '@/test-support/act-mount';

/**
 * LA VUE AMIS, MONTÉE (#21317) — `/discover` sur le port de recette (trois
 * demandes reçues, une envoyée, trois suggestions) : UNE liste sans onglets,
 * ses sections dans l'ordre, absentes quand elles sont vides, et les anciennes
 * adresses d'onglet qui ouvrent toujours le bon endroit.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadInterfaceCatalog('fr'), loadMyFriendsCatalog('fr')]);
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
  resetFixtureFriendSuggestionsForTests();
});

async function attendre(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 150 && !condition(); i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
}

async function ouvrir(address: string): Promise<void> {
  const { Router } = createRouter({ discover: { pattern: '/discover', screen: () => import('./discover') } }, () => <p>absent</p>);
  navigate(address, true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(<Router wrap={(children) => children} skeleton={null} />);
  });
  await attendre(() => container.querySelector('[data-discover-panel]') !== null);
}

const sections = () => [...container.querySelectorAll('[data-friends-section]')].map((el) => el.getAttribute('data-friends-section'));
const section = (name: string) => container.querySelector(`[data-friends-section="${name}"]`);
const rows = (name: string, selector: string) => [...(section(name)?.querySelectorAll(selector) ?? [])];

describe('la vue Amis est une liste, sans onglets', () => {
  test('la recherche en tête, puis « À répondre », « Suggestions », « En attente », dans cet ordre', async () => {
    await ouvrir('/discover');
    await attendre(() => sections().length === 3);

    expect(container.querySelector('[role="tablist"]')).toBeNull();
    expect(container.querySelector('[role="tab"]')).toBeNull();
    expect(container.querySelector('h1')?.textContent).toBe('Amis');
    expect(sections()).toEqual(['received', 'suggestions', 'sent']);
    expect([...container.querySelectorAll('[data-friends-section] [role="heading"] [data-kit-section-title]')].map((h) => h.textContent)).toEqual(['À répondre', 'Suggestions', 'En attente']);
    expect([...container.querySelectorAll('[data-friends-section] [role="heading"] [data-kit-section-count]')].map((h) => h.textContent)).toEqual(['3', '1']);
    const search = container.querySelector('[data-discover-search]');
    expect(search).not.toBeNull();
    expect(search?.compareDocumentPosition(section('received') as Element)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(rows('received', '[data-request]')).toHaveLength(3);
    expect(rows('suggestions', '[data-suggestion]').map((el) => el.getAttribute('data-suggestion'))).toEqual(['u-selma', 'u-tiago', 'u-nora']);
    expect(rows('sent', '[data-request]')).toHaveLength(1);
    expect(container.querySelector('[data-discover-invite]')).not.toBeNull();
    expect(container.querySelector('[data-presence]')).toBeNull();
  });

  test('une section vide n’existe pas : ni titre, ni liste', async () => {
    appQueryClient.setQueryData<FriendSuggestionsResponse>(FRIEND_SUGGESTIONS_QUERY_KEY, { day: '2026-12-02', dailyLimit: 1, refreshesAt: '2026-12-03T00:00:00.000Z', suggestions: [] });
    appQueryClient.setQueryData<FriendRequestsData>(friendRequestsQueryKey('sent'), { pages: [{ requests: [], nextCursor: null }], pageParams: [null] });
    await ouvrir('/discover');
    await attendre(() => sections().length > 0);

    expect(sections()).toEqual(['received']);
    expect(container.textContent).not.toContain('Suggestions');
    expect(container.textContent).not.toContain('En attente');
  });

  test('rien à traiter : un état vide dessiné, la recherche et l’invitation restent', async () => {
    const empty: FriendRequestsData = { pages: [{ requests: [], nextCursor: null }], pageParams: [null] };
    appQueryClient.setQueryData<FriendSuggestionsResponse>(FRIEND_SUGGESTIONS_QUERY_KEY, { day: '2026-12-02', dailyLimit: 1, refreshesAt: '2026-12-03T00:00:00.000Z', suggestions: [] });
    appQueryClient.setQueryData<FriendRequestsData>(friendRequestsQueryKey('sent'), empty);
    appQueryClient.setQueryData<FriendRequestsData>(friendRequestsQueryKey('received'), empty);
    await ouvrir('/discover');
    await attendre(() => container.querySelector('[data-discover-empty="friends"]') !== null);

    expect(sections()).toEqual([]);
    expect(container.querySelector('[data-discover-empty="friends"]')?.textContent).toContain('Rien à traiter pour l’instant');
    expect(container.querySelector('[data-discover-search]')).not.toBeNull();
    expect(container.querySelector('[data-discover-invite]')).not.toBeNull();
  });
});

describe('les lignes entrent en montée décalée, comme iOS', () => {
  test('les listes de demandes et de suggestions portent l’entrée en montée, sur les jetons du kit', async () => {
    await ouvrir('/discover');
    await attendre(() => sections().length === 3);
    for (const selector of ['[data-request-list="received"]', '[data-suggestion-list]', '[data-request-list="sent"]']) {
      expect(container.querySelector(selector)?.hasAttribute('data-discover-rise')).toBe(true);
    }
    const css = readFileSync(new URL('../styles/discover-rows.css', import.meta.url), 'utf8');
    expect(css).toContain('[data-discover-rise] > li');
    expect(css).toContain('var(--motion-rise-duration) var(--motion-rise)');
    expect(css).toContain('var(--motion-rise-step)');
    expect(css).toContain('prefers-reduced-motion: reduce');
  });

  test('une ligne ajoutée plus tard (page suivante) monte tout de suite, et le pied de pagination ne monte pas', () => {
    const css = readFileSync(new URL('../styles/discover-rows.css', import.meta.url), 'utf8');
    expect(css).toContain('var(--discover-row-rank, 0)');
    expect(css).not.toContain('var(--discover-row-rank, 6)');
    expect(css).toContain('[data-discover-rise] > li:not([data-pagination-footer])');
  });
});

describe('une ligne retirée se replie et rend le focus à sa voisine', () => {
  test('refuser une demande : la ligne sort en repli, inerte, et le focus passe à la demande suivante', async () => {
    await ouvrir('/discover');
    await attendre(() => sections().length === 3);
    const [first, second] = rows('received', '[data-request]');
    const reject = first?.querySelector<HTMLButtonElement>('[data-request-reject]');
    reject?.focus();
    await act(async () => reject?.click());
    const leaving = section('received')?.querySelector(`[data-request="${first?.getAttribute('data-request')}"]`);
    if (leaving !== null && leaving !== undefined) expect(leaving.hasAttribute('data-row-exiting')).toBe(true);
    expect(second?.contains(document.activeElement)).toBe(true);
  });

  test('écarter la dernière suggestion rend le focus au titre de sa section, faute de voisine', async () => {
    await ouvrir('/discover');
    await attendre(() => sections().length === 3);
    for (const id of ['u-selma', 'u-tiago']) {
      await act(async () => (section('suggestions')?.querySelector(`[data-suggestion="${id}"] [data-suggestion-dismiss]`) as HTMLButtonElement).click());
      await attendre(() => container.querySelector(`[data-suggestion="${id}"]`) === null);
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 400));
      });
    }
    const dismiss = section('suggestions')?.querySelector<HTMLButtonElement>('[data-suggestion="u-nora"] [data-suggestion-dismiss]');
    dismiss?.focus();
    await act(async () => dismiss?.click());
    expect(document.activeElement?.closest('[data-friends-section]')).not.toBeNull();
    expect(document.activeElement?.closest('[data-suggestion]') ?? null).toBeNull();
  });
});

describe('la recherche reste sous l’en-tête quand la liste défile, comme iOS', () => {
  test('le champ vit dans un bloc collant du cadre qui défile, au-dessus des résultats et des sections', async () => {
    await ouvrir('/discover');
    await attendre(() => sections().length === 3);
    const sticky = container.querySelector<HTMLElement>('[data-discover-search-sticky]');
    expect(sticky?.className).toContain('sticky');
    expect(sticky?.style.top).toBe('0px');
    expect(sticky?.querySelector('[data-discover-search]')).not.toBeNull();
    expect(sticky?.parentElement?.getAttribute('data-discover-panel')).toBe('friends');
    expect(sticky?.querySelector('[data-friends-section]')).toBeNull();
  });
});

describe('les gestes de la section « Suggestions »', () => {
  test('« Ajouter » : la personne reste à sa place, « En attente », sans doublon dans la section du bas', async () => {
    await ouvrir('/discover');
    await attendre(() => sections().length === 3);
    act(() => {
      (section('suggestions')?.querySelector('[data-suggestion="u-selma"] [data-connection="none"]') as HTMLButtonElement).click();
    });
    await attendre(() => section('suggestions')?.querySelector('[data-suggestion="u-selma"]')?.getAttribute('data-relationship') === 'pendingSent');

    expect(section('suggestions')?.querySelector('[data-suggestion="u-selma"]')?.textContent).toContain('En attente');
    expect(rows('sent', '[data-request]')).toHaveLength(1);
    expect(section('sent')?.textContent).not.toContain('Selma Okoye');
  });

  test('« Ajouter » se sent au geste, avant la réponse du réseau', async () => {
    const cues: HapticCue[] = [];
    installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
    try {
      await ouvrir('/discover');
      await attendre(() => sections().length === 3);
      act(() => {
        (section('suggestions')?.querySelector('[data-suggestion="u-tiago"] [data-connection="none"]') as HTMLButtonElement).click();
      });
      expect(cues).toContain('success');
    } finally {
      installHapticsDriver(null);
    }
  });

  test('écarter retire la ligne ; la dernière écartée, la section disparaît', async () => {
    await ouvrir('/discover');
    await attendre(() => sections().length === 3);
    for (const id of ['u-selma', 'u-tiago', 'u-nora']) {
      act(() => {
        (section('suggestions')?.querySelector(`[data-suggestion="${id}"] [data-suggestion-dismiss]`) as HTMLButtonElement).click();
      });
      await attendre(() => container.querySelector(`[data-suggestion="${id}"]`) === null);
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 400));
      });
    }
    expect(sections()).toEqual(['received', 'sent']);
  });
});

describe('les adresses d’avant restent servies', () => {
  test('`?onglet=requests` ouvre la liste entière, « À répondre » comprise', async () => {
    await ouvrir('/discover?onglet=requests');
    await attendre(() => sections().length === 3);
    expect(container.querySelector('[data-discover-panel]')?.getAttribute('data-discover-panel')).toBe('friends');
    expect(sections()).toContain('received');
  });

  test('`?onglet=requests&demandes=sent` ouvre la liste et la place sur « En attente », y compris quand les sections du dessus arrivent après', async () => {
    const placed: (string | null)[] = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function scrollIntoView(this: Element) {
      placed.push(this.getAttribute('data-friends-section'));
    };
    try {
      await ouvrir('/discover?onglet=requests&demandes=sent');
      await attendre(() => sections().length === 3);
      expect(sections()).toContain('sent');
      expect(placed.length).toBeGreaterThan(0);
      expect(new Set(placed)).toEqual(new Set(['sent']));

      const before = placed.length;
      act(() => {
        container.querySelector('[data-discover-panel]')?.dispatchEvent(new Event('wheel'));
      });
      await act(async () => {
        appQueryClient.setQueryData<FriendSuggestionsResponse>(FRIEND_SUGGESTIONS_QUERY_KEY, { day: '2026-12-02', dailyLimit: 1, refreshesAt: '2026-12-03T00:00:00.000Z', suggestions: [] });
        await new Promise((resolve) => setTimeout(resolve, 30));
      });
      expect(sections()).toEqual(['received', 'sent']);
      expect(placed.length).toBe(before);
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  test('sans section visée, la liste ne se déplace pas d’elle-même', async () => {
    const placed: Element[] = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function scrollIntoView(this: Element) {
      placed.push(this);
    };
    try {
      await ouvrir('/discover');
      await attendre(() => sections().length === 3);
      expect(placed).toHaveLength(0);
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  test('`?onglet=blocked` ouvre les bloqués, sous leur titre, avec un retour vers la vue Amis', async () => {
    await ouvrir('/discover?onglet=blocked');
    await attendre(() => container.querySelector('[data-blocked]') !== null);
    expect(container.querySelector('[data-discover-panel]')?.getAttribute('data-discover-panel')).toBe('blocked');
    expect(container.querySelector('h1')?.textContent).toBe('Bloqués');
    expect(container.querySelector('[data-discover-back]')?.getAttribute('href')).toBe('/discover');
    expect(sections()).toEqual([]);
  });

  test('« Personnes bloquées » se range derrière ⋯ de l’en-tête, comme le menu d’iOS, et ouvre les bloqués', async () => {
    await ouvrir('/discover');
    const more = container.querySelector<HTMLButtonElement>('header [data-friends-more] button');
    expect(more?.getAttribute('aria-label')).toBe('Plus');
    expect(more?.getAttribute('aria-haspopup')).toBe('menu');
    expect(more?.hasAttribute('data-kit-btn-glass')).toBe(true);
    expect(document.querySelector('[data-friends-list="blocked"]')).toBeNull();
    await act(async () => more?.click());
    const menu = document.querySelector<HTMLElement>('[role="menu"][data-friends-more-menu]');
    expect(menu?.hasAttribute('data-layer-motion')).toBe(true);
    const item = menu?.querySelector<HTMLAnchorElement>('a[role="menuitem"][data-friends-list="blocked"]');
    expect(item?.textContent).toBe('Personnes bloquées');
    expect(item?.getAttribute('href')).toBe('/discover?onglet=blocked');
    await act(async () => item?.click());
    await attendre(() => container.querySelector('[data-blocked]') !== null);
    expect(container.querySelector('h1')?.textContent).toBe('Bloqués');
  });

  test('`?onglet=circles` ouvre les cercles', async () => {
    await ouvrir('/discover?onglet=circles');
    expect(container.querySelector('[data-discover-panel]')?.getAttribute('data-discover-panel')).toBe('circles');
    expect(container.querySelector('h1')?.textContent).toBe('Cercles');
  });
});

describe('« Mon réseau » en tête de la vue Amis (#21589)', () => {
  const tile = (door: 'friends' | 'circles') =>
    [...container.querySelectorAll<HTMLButtonElement>('[data-friends-network] [data-kit-action-hit]')].find((hit) => hit.textContent?.trim() === (door === 'friends' ? 'Amis' : 'Cercles')) ?? null;

  test('deux tuiles titrées, Amis puis Cercles, avant les sections ; pas de Carnet sur le web', async () => {
    await ouvrir('/discover');
    await attendre(() => sections().length === 3);
    const network = container.querySelector('[data-friends-network]');
    expect(network?.querySelector('[role="heading"][aria-level="2"]')?.textContent).toContain('Mon réseau');
    expect([...(network?.querySelectorAll('[data-kit-action-hit]') ?? [])].map((el) => el.textContent?.trim())).toEqual(['Amis', 'Cercles']);
    expect(network?.compareDocumentPosition(section('received') as Element)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(network?.textContent).not.toContain('Carnet');
  });

  test('« Amis » ouvre « Mes amis »', async () => {
    await ouvrir('/discover');
    await attendre(() => tile('friends') !== null);
    act(() => {
      tile('friends')?.click();
    });
    expect(window.location.pathname).toBe('/discover/friends');
  });

  test('« Cercles » ouvre les cercles de la vue Amis', async () => {
    await ouvrir('/discover');
    await attendre(() => tile('circles') !== null);
    act(() => {
      tile('circles')?.click();
    });
    expect(`${window.location.pathname}${window.location.search}`).toBe('/discover?onglet=circles');
  });

  test('pendant une recherche, les tuiles s’effacent', async () => {
    await ouvrir('/discover');
    await attendre(() => tile('friends') !== null);
    typeInto(container.querySelector<HTMLInputElement>('[data-discover-search]'), 'selma');
    await attendre(() => container.querySelector('[data-friends-network]') === null);
    expect(container.querySelector('[data-friends-network]')).toBeNull();
  });
});

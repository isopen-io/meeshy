import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { VIEWER_ID } from '@/lib/api/fixtures-base';
import { suggestionsSeen } from '@/lib/view/suggestions-seen';
import { resetFixtureFriendSuggestionsForTests } from '@/lib/api/fixtures-friend-suggestions';
import { resetFixtureFriendsForTests } from '@/lib/api/fixtures-friends';
import { FRIENDS_QUERY_PREFIX, friendRequestsQueryKey, type FriendRequestsData } from '@/lib/api/friend-requests';
import { FRIEND_SUGGESTIONS_QUERY_KEY, type FriendSuggestionsResponse } from '@/lib/api/friend-suggestions';
import { appQueryClient } from '@/lib/api/query-client';
import { RELATION_LINKS_QUERY_KEY, decodeRelationLink, type RelationLink } from '@/lib/api/relations';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadMyFriendsCatalog } from '@/lib/i18n-my-friends-catalog';
import { createRouter, navigate } from '@/lib/router';
import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import { typeInto } from '@/test-support/act-mount';

/**
 * LA VUE AMIS, MONTÉE (#21317, #22495) — `/discover` sur le port de recette
 * (trois demandes reçues, un ami, une envoyée, trois suggestions) : UNE liste
 * sans onglets, ouverte sur la puce « Amis » ; « Tout » montre ses sections
 * dans l'ordre, absentes quand elles sont vides ; les anciennes adresses
 * d'onglet ouvrent toujours le bon endroit.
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
  suggestionsSeen.forget(VIEWER_ID);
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
const chips = () => [...container.querySelectorAll('[data-friends-chip]')].map((el) => el.getAttribute('data-friends-chip'));

/** Touche une puce du rail de sections, une fois qu'elle a paru. */
async function puce(chip: string): Promise<void> {
  await attendre(() => container.querySelector(`[data-friends-chip="${chip}"]`) !== null);
  await act(async () => (container.querySelector(`[data-friends-chip="${chip}"]`) as HTMLButtonElement).click());
}

/** « Tout » : les quatre sections du port de recette, « En attente » sous les amis. */
async function toutVoir(): Promise<void> {
  await attendre(() => sections().length === 2);
  await puce('all');
  await attendre(() => sections().length === 4);
}

describe('la vue Amis est une liste, sans onglets', () => {
  test('l’ouvrir retient le jour servi : ses suggestions ne sont plus nouvelles (#26118)', async () => {
    await ouvrir('/discover');
    await attendre(() => suggestionsSeen.dayOf(VIEWER_ID) !== null);
    expect(suggestionsSeen.dayOf(VIEWER_ID)).toBe('2026-12-02');
  });

  test('elle s’ouvre sur la puce « Amis » : les amis, puis « En attente » dessous (#22495, G1)', async () => {
    await ouvrir('/discover');
    await attendre(() => sections().length === 2);

    expect(container.querySelector('[role="tablist"]')).toBeNull();
    expect(container.querySelector('[role="tab"]')).toBeNull();
    expect(chips()).toEqual(['all', 'received', 'friends', 'suggestions']);
    expect([...container.querySelectorAll('[data-friends-chip]')].map((el) => el.textContent)).toEqual(['Tout', 'À répondre · 3', 'Amis · 1', 'Suggestions']);
    expect(container.querySelector('[data-friends-rail]')?.getAttribute('data-friends-rail')).toBe('friends');
    expect(sections()).toEqual(['friends', 'sent']);
    expect(section('friends')?.contains(section('sent'))).toBe(true);
    expect(rows('friends', '[data-my-friend]').map((el) => el.getAttribute('data-my-friend'))).toHaveLength(1);
    expect(container.querySelector('[data-discover-invite]')).toBeNull();
  });

  test('« Tout » : la recherche en tête, puis « À répondre », « Amis » et « En attente », « Suggestions », dans cet ordre', async () => {
    await ouvrir('/discover');
    await toutVoir();

    expect(container.querySelector('h1')?.textContent).toBe('Amis');
    expect(sections()).toEqual(['received', 'friends', 'sent', 'suggestions']);
    expect([...container.querySelectorAll('[data-friends-section] [role="heading"] [data-kit-section-title]')].map((h) => h.textContent)).toEqual(['À répondre', 'Amis', 'En attente', 'Suggestions']);
    expect([...container.querySelectorAll('[data-friends-section] [role="heading"] [data-kit-section-count]')].map((h) => h.textContent)).toEqual(['3', '1', '1']);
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

    expect(sections()).toEqual(['received', 'friends']);
    expect(chips()).toEqual([]);
    expect(container.textContent).not.toContain('Suggestions');
    expect(container.textContent).not.toContain('En attente');
  });

  test('rien à traiter : un état vide dessiné, la recherche et l’invitation restent', async () => {
    const empty: FriendRequestsData = { pages: [{ requests: [], nextCursor: null }], pageParams: [null] };
    appQueryClient.setQueryData<FriendSuggestionsResponse>(FRIEND_SUGGESTIONS_QUERY_KEY, { day: '2026-12-02', dailyLimit: 1, refreshesAt: '2026-12-03T00:00:00.000Z', suggestions: [] });
    appQueryClient.setQueryData<FriendRequestsData>(friendRequestsQueryKey('sent'), empty);
    appQueryClient.setQueryData<FriendRequestsData>(friendRequestsQueryKey('received'), empty);
    appQueryClient.setQueryData<FriendRequestsData>(friendRequestsQueryKey('accepted'), empty);
    await ouvrir('/discover');
    await attendre(() => container.querySelector('[data-discover-empty="friends"]') !== null);

    expect(sections()).toEqual([]);
    expect(container.querySelector('[data-discover-empty="friends"]')?.textContent).toContain('Rien à traiter pour l’instant');
    expect(container.querySelector('[data-discover-search]')).not.toBeNull();
    expect(container.querySelector('[data-discover-invite]')).not.toBeNull();
  });
});

describe('la section « Amis » (#22495, A, B, C)', () => {
  test('les amis rangés sous leur lettre, chaque ligne la sienne, « Écrire » au bout', async () => {
    await ouvrir('/discover');
    await attendre(() => section('friends') !== null);
    const letter = section('friends')?.querySelector('[data-alpha-letter="B"]');
    expect(letter?.getAttribute('role')).toBe('heading');
    expect(letter?.getAttribute('aria-level')).toBe('3');
    const row = section('friends')?.querySelector('[data-alpha-group="B"] [data-my-friend] [data-friend-row]');
    expect(row).not.toBeNull();
    expect(row?.querySelector('button[data-friend-row-hit]')?.getAttribute('aria-label')).toContain('Bruno');
    expect(row?.querySelector('button[data-friend-write]')).not.toBeNull();
    expect(row?.textContent).not.toContain('En ligne');
  });

  test('un ami seul : pas d’index A…Z, la liste ne défile pas', async () => {
    await ouvrir('/discover');
    await attendre(() => section('friends') !== null);
    expect(container.querySelector('[data-alpha-index]')).toBeNull();
  });

  test('le clic droit ouvre l’aperçu de l’ami et son menu, dans l’ordre, « Bloquer » à part et en dernier', async () => {
    await ouvrir('/discover');
    await attendre(() => section('friends')?.querySelector('[data-friend-row]') !== null);
    const row = section('friends')?.querySelector<HTMLElement>('[data-friend-row]');
    await act(async () => {
      row?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
    });
    await attendre(() => document.querySelector('[data-friend-preview] [data-friend-menu]') !== null);
    const preview = document.querySelector('[data-friend-preview]');
    expect(preview?.textContent).toContain('Bruno');
    const items = [...(preview?.querySelectorAll('[data-friend-menu-item]') ?? [])].map((el) => el.getAttribute('data-friend-menu-item'));
    expect(items.slice(0, 3)).toEqual(['profile', 'write', 'call']);
    expect(items.at(-1)).toBe('block');
    const order = ['profile', 'write', 'call', 'circle', 'directions', 'battery', 'rename', 'block'];
    expect([...items].sort((a, b) => order.indexOf(a ?? '') - order.indexOf(b ?? ''))).toEqual(items);
    expect([...(preview?.querySelectorAll<HTMLElement>('[data-friend-menu-item]') ?? [])].every((el) => el.style.minHeight === '44px')).toBe(true);
  });
});

describe('les lignes entrent en montée décalée, comme iOS', () => {
  test('les listes de demandes et de suggestions portent l’entrée en montée, sur les jetons du kit', async () => {
    await ouvrir('/discover');
    await toutVoir();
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
    await toutVoir();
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
    await toutVoir();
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
    /* Le titre d'une section qui se replie est inerte : le focus n'y tient pas (#25411). */
    expect(document.activeElement?.closest('[inert]') ?? null).toBeNull();
  });
});

describe('la recherche reste sous l’en-tête quand la liste défile, comme iOS', () => {
  test('le champ vit dans un bloc collant du cadre qui défile, au-dessus des résultats et des sections', async () => {
    await ouvrir('/discover');
    await attendre(() => sections().length === 2);
    const sticky = container.querySelector<HTMLElement>('[data-discover-search-sticky]');
    expect(sticky?.className).toContain('sticky');
    expect(sticky?.style.top).toBe('0px');
    expect(sticky?.querySelector('[data-discover-search]')).not.toBeNull();
    expect(sticky?.parentElement?.getAttribute('data-discover-panel')).toBe('friends');
    expect(sticky?.querySelector('[data-friends-section]')).toBeNull();
  });
});

describe('les gestes de la section « Suggestions »', () => {
  test('« Ajouter » : la personne reste à sa place, « En attente », sans doublon dans la section des envoyées', async () => {
    await ouvrir('/discover');
    await toutVoir();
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
      await attendre(() => sections().length === 2);
      await puce('suggestions');
      await attendre(() => section('suggestions') !== null);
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
    await toutVoir();
    for (const id of ['u-selma', 'u-tiago', 'u-nora']) {
      act(() => {
        (section('suggestions')?.querySelector(`[data-suggestion="${id}"] [data-suggestion-dismiss]`) as HTMLButtonElement).click();
      });
      await attendre(() => container.querySelector(`[data-suggestion="${id}"]`) === null);
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 400));
      });
    }
    expect(sections()).toEqual(['received', 'friends', 'sent']);
    expect(chips()).toEqual([]);
  });
});

describe('les suggestions suivent mes cercles (#26647)', () => {
  test('une personne qui vient d’entrer dans mes cercles quitte « Suggestions », sans relire la file', async () => {
    await ouvrir('/discover');
    await toutVoir();
    await attendre(() => appQueryClient.getQueryState(RELATION_LINKS_QUERY_KEY)?.fetchStatus === 'idle');
    const servies = appQueryClient.getQueryState(FRIEND_SUGGESTIONS_QUERY_KEY)?.dataUpdatedAt;

    act(() => {
      appQueryClient.setQueryData(RELATION_LINKS_QUERY_KEY, [
        decodeRelationLink({ userId: 'u-tiago', effectiveLevel: 'ACQUAINTANCE', grantedByMe: 'ACQUAINTANCE', since: null, progress: {}, eligibleFor: null }) as RelationLink,
      ]);
    });
    await attendre(() => rows('suggestions', '[data-suggestion]').length === 2);

    expect(rows('suggestions', '[data-suggestion]').map((el) => el.getAttribute('data-suggestion'))).toEqual(['u-selma', 'u-nora']);
    expect(appQueryClient.getQueryState(FRIEND_SUGGESTIONS_QUERY_KEY)?.dataUpdatedAt).toBe(servies);
  });
});

describe('les adresses d’avant restent servies', () => {
  test('`?onglet=requests` ouvre la liste sur « À répondre »', async () => {
    await ouvrir('/discover?onglet=requests');
    await attendre(() => section('received') !== null);
    expect(container.querySelector('[data-discover-panel]')?.getAttribute('data-discover-panel')).toBe('friends');
    expect(container.querySelector('[data-friends-rail]')?.getAttribute('data-friends-rail')).toBe('received');
    expect(sections()).toEqual(['received']);
  });

  test('`?onglet=requests&demandes=sent` ouvre la liste et la place sur « En attente », y compris quand les sections du dessus arrivent après', async () => {
    const placed: (string | null)[] = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function scrollIntoView(this: Element) {
      placed.push(this.getAttribute('data-friends-section'));
    };
    try {
      await ouvrir('/discover?onglet=requests&demandes=sent');
      await attendre(() => section('sent') !== null);
      expect(container.querySelector('[data-friends-rail]')?.getAttribute('data-friends-rail')).toBe('friends');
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
      expect(sections()).toEqual(['received', 'friends', 'sent']);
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
      await attendre(() => sections().length === 2);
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

describe('« Cercles » dans l’en-tête, plus de tuiles « Mon réseau » (#22495, G1)', () => {
  test('« Cercles » est un bouton de l’en-tête, avant ⋯ ; ni tuiles ni Carnet sur le web', async () => {
    await ouvrir('/discover');
    await attendre(() => sections().length === 2);
    const circles = container.querySelector<HTMLButtonElement>('header button[data-friends-circles]');
    expect(circles?.getAttribute('aria-label')).toBe('Cercles');
    expect(circles?.hasAttribute('data-kit-btn-glass')).toBe(true);
    expect(container.querySelector('[data-friends-network]')).toBeNull();
    expect(container.textContent).not.toContain('Mon réseau');
    expect(container.textContent).not.toContain('Carnet');
  });

  test('« Cercles » ouvre les cercles de la vue Amis', async () => {
    await ouvrir('/discover');
    await attendre(() => container.querySelector('header button[data-friends-circles]') !== null);
    act(() => {
      container.querySelector<HTMLButtonElement>('header button[data-friends-circles]')?.click();
    });
    expect(`${window.location.pathname}${window.location.search}`).toBe('/discover?onglet=circles');
  });

  test('pendant une recherche, les puces s’effacent', async () => {
    await ouvrir('/discover');
    await attendre(() => chips().length > 0);
    typeInto(container.querySelector<HTMLInputElement>('[data-discover-search]'), 'selma');
    await attendre(() => container.querySelector('[data-friends-rail]') === null);
    expect(container.querySelector('[data-friends-rail]')).toBeNull();
  });
});

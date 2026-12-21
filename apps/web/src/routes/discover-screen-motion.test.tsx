import { QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

import { resetFixtureFriendSuggestionsForTests } from '@/lib/api/fixtures-friend-suggestions';
import { resetFixtureFriendsForTests } from '@/lib/api/fixtures-friends';
import { appQueryClient } from '@/lib/api/query-client';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { createRouter, navigate } from '@/lib/router';
import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import DiscoverScreen from './discover';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();
const noop = () => undefined;
const ROW = 60;

type Played = { readonly row: string | undefined; readonly keyframes: readonly Keyframe[] };
const played: Played[] = [];
const restorers: (() => void)[] = [];

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/discover' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

beforeEach(() => {
  resetFixtureFriendsForTests();
  resetFixtureFriendSuggestionsForTests();
  appQueryClient.clear();
  played.splice(0);
});

afterEach(() => {
  mounter.unmountAll();
  installHapticsDriver(null);
  appQueryClient.clear();
  restorers.splice(0).reverse().forEach((restore) => restore());
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const { Router } = createRouter({ discover: { pattern: '/discover', screen: async () => ({ default: DiscoverScreen }) } }, () => <p>absent</p>);

const settle = async (ms = 40) => {
  for (let round = 0; round < Math.ceil(ms / 5); round += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
};

const mountScreen = async (address = '/discover') => {
  navigate(address, true);
  const host = await mounter.mount(
    <QueryClientProvider client={appQueryClient}>
      <Router wrap={(children) => children} skeleton={null} />
    </QueryClientProvider>,
  );
  await settle();
  return host;
};

/** La vue Amis v2 (#22495) s'ouvre sur la puce « Amis » : « Tout » montre les demandes, les suggestions et l'invitation. */
const showAll = async (host: ParentNode) => {
  const all = host.querySelector<HTMLElement>('[data-friends-chip="all"]');
  if (all === null || all.getAttribute('aria-checked') === 'true') return;
  await act(async () => all.click());
  await settle();
};

const mountAll = async () => {
  const host = await mountScreen();
  await showAll(host);
  return host;
};

const recordCues = (): HapticCue[] => {
  const cues: HapticCue[] = [];
  installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
  return cues;
};

const animated = () => {
  const proto = HTMLElement.prototype;
  const ownAnimate = Object.getOwnPropertyDescriptor(proto, 'animate');
  const ownRect = Object.getOwnPropertyDescriptor(proto, 'getBoundingClientRect');
  const realMatchMedia = window.matchMedia;
  window.matchMedia = ((query: string) => ({ matches: query.includes('no-preference'), media: query, addEventListener: noop, removeEventListener: noop })) as unknown as typeof window.matchMedia;
  proto.animate = function (this: HTMLElement, keyframes: Keyframe[] | PropertyIndexedKeyframes | null) {
    played.push({ row: this.dataset.row, keyframes: Array.isArray(keyframes) ? keyframes : [] });
    return { finished: new Promise<void>(noop), cancel: noop } as unknown as Animation;
  } as typeof proto.animate;
  proto.getBoundingClientRect = function (this: HTMLElement) {
    const frame = this.closest('[data-discover-panel]');
    const rows = frame === null ? [] : [...frame.querySelectorAll('[data-row]:not([data-row-exiting])')];
    const index = this.hasAttribute('data-row') ? rows.indexOf(this) : -1;
    const top = index < 0 ? 0 : index * ROW;
    const height = index < 0 ? 600 : ROW;
    return { top, bottom: top + height, height, left: 0, right: 320, width: 320, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
  };
  restorers.push(() => {
    window.matchMedia = realMatchMedia;
    if (ownAnimate === undefined) Reflect.deleteProperty(proto, 'animate');
    else Object.defineProperty(proto, 'animate', ownAnimate);
    if (ownRect === undefined) Reflect.deleteProperty(proto, 'getBoundingClientRect');
    else Object.defineProperty(proto, 'getBoundingClientRect', ownRect);
  });
};

const click = async (element: Element | null | undefined) => {
  expect(element).toBeTruthy();
  await act(async () => (element as HTMLElement).click());
  await settle();
};

const typeInto = async (field: HTMLInputElement | null, value: string) => {
  expect(field).toBeTruthy();
  await act(async () => {
    const input = field as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

describe('les gestes de la vue Amis se sentent, comme sur iOS', () => {
  test('écarter une suggestion donne un retour léger', async () => {
    const host = await mountAll();
    const cues = recordCues();
    await click(host.querySelector('[data-suggestion-dismiss]'));
    expect(cues).toEqual(['light']);
  });

  test('confirmer « Débloquer » donne un retour moyen', async () => {
    const host = await mountScreen('/discover?onglet=blocked');
    await click(host.querySelector('[data-unblock]'));
    const cues = recordCues();
    await click(document.querySelector('[data-confirm-dialog="unblock"] [data-confirm="confirm"]'));
    expect(cues).toEqual(['medium']);
  });

  test('une invitation envoyée se sent comme une réussite, refusée comme un avertissement', async () => {
    const host = await mountAll();
    const cues = recordCues();
    await typeInto(host.querySelector<HTMLInputElement>('[data-discover-invite-email]'), 'nouvelle@exemple.fr');
    await act(async () => host.querySelector<HTMLFormElement>('[data-discover-invite]')?.requestSubmit());
    await settle();
    expect(cues).toEqual(['success']);
    await typeInto(host.querySelector<HTMLInputElement>('[data-discover-invite-email]'), 'deja@meeshy.me');
    await act(async () => host.querySelector<HTMLFormElement>('[data-discover-invite]')?.requestSubmit());
    await settle();
    expect(cues).toEqual(['success', 'warning']);
  });
});

describe('la dernière ligne d’une section sort en se repliant, la section avec elle', () => {
  test('annuler l’unique demande en attente : la section « En attente » se replie avant de quitter le DOM', async () => {
    animated();
    const host = await mountAll();
    const section = host.querySelector('[data-friends-section="sent"]');
    expect(section?.querySelectorAll('[data-request-cancel]').length).toBe(1);
    await click(section?.querySelector('[data-request-cancel]'));
    expect(host.querySelector('[data-friends-section="sent"]')?.hasAttribute('data-row-exiting')).toBe(true);
  });

  test('débloquer l’unique bloqué : sa liste se replie, et l’état vide n’arrive qu’après', async () => {
    animated();
    const host = await mountScreen('/discover?onglet=blocked');
    await click(host.querySelector('[data-unblock]'));
    await click(document.querySelector('[data-confirm-dialog="unblock"] [data-confirm="confirm"]'));
    expect(host.querySelector('[data-blocked-list]')?.hasAttribute('data-row-exiting')).toBe(true);
    expect(host.querySelector('[data-blocked-list] [data-blocked]')).not.toBeNull();
    expect(host.querySelector('[data-discover-empty="blocked"]')).toBeNull();
  });
});

describe('les lignes du dessous remontent en glissant (FLIP de la liste)', () => {
  test('chaque ligne de la vue Amis et des bloqués porte son identité de rangée', async () => {
    const host = await mountAll();
    expect(host.querySelectorAll('[data-request-bucket="received"][data-row]').length).toBe(3);
    expect(host.querySelectorAll('[data-suggestion][data-row]').length).toBeGreaterThan(0);
    expect(host.querySelectorAll('[data-request-bucket="sent"][data-row]').length).toBe(1);
    mounter.unmountAll();
    const blocked = await mountScreen('/discover?onglet=blocked');
    expect(blocked.querySelectorAll('[data-blocked][data-row]').length).toBe(1);
  });

  test('refuser la première demande fait glisser celles du dessous', async () => {
    animated();
    const host = await mountAll();
    const first = host.querySelector('[data-request-bucket="received"]');
    const below = [...host.querySelectorAll('[data-request-bucket="received"]')].slice(1).map((row) => row.getAttribute('data-row'));
    await click(first?.querySelector('[data-request-reject]'));
    const glided = played.filter((p) => p.keyframes.some((frame) => String(frame.transform ?? '').startsWith('translateY('))).map((p) => p.row);
    below.forEach((id) => expect(glided).toContain(id ?? ''));
  });
});

describe('la recherche de personnes attend comme la liste qu’elle prépare', () => {
  const pending = () => new Promise<never>(() => undefined);
  const search = (host: ParentNode) => host.querySelector<HTMLInputElement>('[data-discover-search]');

  test('première recherche : des rangées fantômes, annoncées aux lecteurs d’écran', async () => {
    void appQueryClient.prefetchQuery({ queryKey: ['users', 'search', 'zora'], queryFn: pending });
    const host = await mountScreen();
    await typeInto(search(host), 'zora');
    await settle(400);
    const state = host.querySelector('[data-discover-search-state="searching"]');
    expect(state?.getAttribute('role')).toBe('status');
    expect(state?.querySelector('[data-discover-skeleton]')).not.toBeNull();
    expect(state?.textContent).toBe('Recherche en cours');
  });

  test('affiner : les résultats restent pleins et une pastille de verre dit la relecture', async () => {
    appQueryClient.setQueryData(['users', 'search', 'ada'], [{ id: 'u-ada', username: 'ada', displayName: 'Ada', avatar: null }]);
    void appQueryClient.prefetchQuery({ queryKey: ['users', 'search', 'adal'], queryFn: pending });
    const host = await mountScreen();
    await typeInto(search(host), 'ada');
    await settle(400);
    expect(host.querySelector('[data-revalidating-pill]')?.getAttribute('data-revalidating-pill')).toBe('hidden');
    await typeInto(search(host), 'adal');
    await settle(400);
    expect(host.querySelectorAll('[data-discover-results] [data-person]').length).toBe(1);
    expect(host.querySelector('[data-revalidating-pill]')?.getAttribute('data-revalidating-pill')).toBe('shown');
  });
});

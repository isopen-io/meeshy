import { QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { communitiesQueryKey, type CommunitySummary } from '@/lib/api/communities';
import { appQueryClient } from '@/lib/api/query-client';
import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadGlobalSearchCatalog } from '@/lib/i18n-global-search-catalog';
import { sessionStore, type AuthenticatedSession } from '@/lib/api/session';
import { recentSearchesKey, readRecentSearches, writeRecentSearches } from '@/lib/search/recent-searches';
import { communitySearchKey } from '@/lib/view/use-global-search';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import GlobalSearchScreen from './global-search-screen';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();
const noop = () => undefined;
const ME = 'u-moi';
const signedInAs = (id: string) =>
  sessionStore.setState({
    session: { status: 'authenticated', token: 'jwt', sessionToken: 's', expiresAt: Number.MAX_SAFE_INTEGER, user: { id, username: id, displayName: id } } as unknown as AuthenticatedSession,
  });

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadInterfaceCatalog('fr'), loadGlobalSearchCatalog('fr')]);
  signedInAs(ME);
});

afterEach(() => {
  mounter.unmountAll();
  localStorage.removeItem(recentSearchesKey(ME));
  localStorage.removeItem(recentSearchesKey('u-autre'));
  signedInAs(ME);
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  sessionStore.setState({ session: { status: 'anonymous' } });
  await releaseHappyDomIfRegistered();
});

const screen = (initialQuery: string, initialTab: string | null, onClose: () => void = noop, leaving = false) => (
  <QueryClientProvider client={appQueryClient}>
    <GlobalSearchScreen initialQuery={initialQuery} initialTab={initialTab} onClose={onClose} leaving={leaving} />
  </QueryClientProvider>
);

const field = (host: ParentNode) => host.querySelector<HTMLInputElement>('input[type="search"]');

describe('la recherche générale se ferme et s’efface comme sur iOS', () => {
  test('une seule croix d’effacement : celle du navigateur est neutralisée', async () => {
    const host = await mounter.mount(screen('', null));
    expect(field(host)?.className).toContain('[&::-webkit-search-cancel-button]:appearance-none');
  });

  test('la saisie se lit à l’événement input, convention du dépôt', async () => {
    const host = await mounter.mount(screen('', null));
    mounter.type(host, 'input[type="search"]', 'l');
    expect(field(host)?.value).toBe('l');
  });

  test('la fermeture est un ✕ en verre du kit, nommé « Fermer »', async () => {
    let closed = 0;
    const host = await mounter.mount(screen('', null, () => (closed += 1)));
    const close = host.querySelector<HTMLButtonElement>('[data-global-search-close]');
    expect(close?.getAttribute('aria-label')).toBe('Fermer');
    expect(close?.hasAttribute('data-kit-btn-glass')).toBe(true);
    await mounter.click(close ?? null);
    expect(closed).toBe(1);
  });
});

/**
 * #25904 — `GlobalSearchView` est un `fullScreenCover` sur iOS : il couvre la racine ET ses surimpressions,
 * le bandeau du haut compris. Le web le dit par la couche supérieure du navigateur (`showModal()`), pas par un
 * `z-index` disputé à celui du bandeau : tout ce qui est hors du dialogue y devient inerte, au doigt comme au
 * clavier, et l'appel garde de quoi passer au-dessus (`use-call-presentation.ts`).
 */
describe('la recherche couvre le bandeau du haut, comme le fullScreenCover d’iOS', () => {
  const dialogOf = (host: ParentNode) => host.querySelector<HTMLDialogElement>('[data-global-search]');

  test('elle s’ouvre en modale : un dialogue dans la couche supérieure, dès la première peinture', async () => {
    const opened: HTMLDialogElement[] = [];
    const original = HTMLDialogElement.prototype.showModal;
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      opened.push(this);
      original.call(this);
    };
    try {
      const host = await mounter.mount(screen('', null));
      const dialog = dialogOf(host);
      expect(dialog?.tagName).toBe('DIALOG');
      expect(dialog?.open).toBe(true);
      expect(opened).toEqual([dialog as HTMLDialogElement]);
    } finally {
      HTMLDialogElement.prototype.showModal = original;
    }
  });

  test('elle couvre le bandeau, donc elle ne lui réserve pas sa hauteur : son haut est l’encoche nue', async () => {
    const host = await mounter.mount(screen('', null));
    expect(dialogOf(host)?.style.getPropertyValue('--safe-top')).toBe('env(safe-area-inset-top, 0px)');
  });

  test('Échap passe par la fermeture de l’hôte, qui tient l’adresse ; le navigateur ne la ferme pas seul', async () => {
    let closed = 0;
    const host = await mounter.mount(screen('', null, () => (closed += 1)));
    const cancel = new Event('cancel', { cancelable: true });
    await act(async () => {
      dialogOf(host)?.dispatchEvent(cancel);
    });
    expect(cancel.defaultPrevented).toBe(true);
    expect(closed).toBe(1);
  });

  test('en sortie, elle quitte la couche supérieure : le bandeau revient au premier toucher', async () => {
    const host = await mounter.mount(screen('', null));
    expect(dialogOf(host)?.open).toBe(true);
    await mounter.rerender(host, screen('', null, noop, true));
    expect(dialogOf(host)?.open).toBe(false);
  });
});

describe('les recherches récentes', () => {
  test('mémoire vide : la phrase d’aide reste', async () => {
    const host = await mounter.mount(screen('', null));
    expect(host.querySelector('[data-search-state="hint"]')).not.toBeNull();
    expect(host.querySelector('[data-search-recent]')).toBeNull();
  });

  test('sous deux caractères, la mémoire se montre, une rangée relance la recherche', async () => {
    writeRecentSearches(ME, ['lina', 'deploiement']);
    const host = await mounter.mount(screen('', null));
    expect(host.querySelector('[data-search-recent]')?.textContent).toContain('Recherches récentes');
    const rows = [...host.querySelectorAll<HTMLButtonElement>('[data-search-recent-query]')];
    expect(rows.map((row) => row.textContent)).toEqual(['lina', 'deploiement']);
    await mounter.click(rows[1] ?? null);
    expect(field(host)?.value).toBe('deploiement');
  });

  test('on en retire une, ou toutes', async () => {
    writeRecentSearches(ME, ['lina', 'deploiement']);
    const host = await mounter.mount(screen('', null));
    await mounter.click(host.querySelector<HTMLButtonElement>('[aria-label="Retirer de l’historique, lina"]'));
    expect(readRecentSearches(ME)).toEqual(['deploiement']);
    await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 700)));
    expect(host.querySelectorAll('[data-search-recent-query]').length).toBe(1);
    await mounter.click(host.querySelector<HTMLButtonElement>('[data-search-recent-clear]'));
    expect(readRecentSearches(ME)).toEqual([]);
    await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 700)));
    expect(host.querySelector('[data-search-state="hint"]')).not.toBeNull();
  });

  test('un autre compte de l’appareil ne voit pas ce que j’ai cherché', async () => {
    writeRecentSearches(ME, ['projet secret']);
    signedInAs('u-autre');
    const host = await mounter.mount(screen('', null));
    expect(host.querySelector('[data-search-recent]')).toBeNull();
    expect(host.querySelector('[data-search-state="hint"]')).not.toBeNull();
  });

  test('Entrée mémorise la requête validée', async () => {
    const host = await mounter.mount(screen('kwame', 'people'));
    await act(async () => {
      field(host)?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(readRecentSearches(ME)).toEqual(['kwame']);
  });
});

describe('le champ et ses onglets se manient comme GlobalSearchView', () => {
  test('le champ actif se voit : son cadre trace un contour de marque au focus', async () => {
    const host = await mounter.mount(screen('', null));
    const frame = field(host)?.closest('label');
    expect(frame?.className).toContain('focus-within:outline-2');
    expect(frame?.style.outlineColor).toBe('var(--color-ios-brand)');
  });

  test('le contre-anneau ne reste pas sur la saisie : le couple de focus vit sur la boîte (#5816)', async () => {
    const host = await mounter.mount(screen('', null));
    expect(field(host)?.closest('label')?.classList.contains('field-box')).toBe(true);
  });

  test('le ✕ d’effacement est une cible pressable et focalisable, et rend le focus au champ', async () => {
    const host = await mounter.mount(screen('lina', null));
    const clear = host.querySelector<HTMLButtonElement>('[aria-label="Effacer la recherche"]');
    expect(clear?.className).toContain('btn-press');
    expect(clear?.className).toContain('focus-visible:outline-2');
    expect(clear?.className).toContain('rounded-chip');
    await mounter.click(clear ?? null);
    expect(field(host)?.value).toBe('');
    expect(document.activeElement).toBe(field(host));
  });

  test('les onglets sont le segmenté du kit : un seul arrêt de tabulation, les flèches changent d’onglet', async () => {
    const host = await mounter.mount(screen('lina', null));
    const tabs = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"][data-search-tab]')];
    expect(tabs.map((tab) => tab.getAttribute('data-search-tab'))).toEqual(['messages', 'posts', 'people', 'communities']);
    expect(host.querySelector('[role="tablist"]')?.classList.contains('kit-seg')).toBe(true);
    expect(tabs.map((tab) => tab.tabIndex)).toEqual([0, -1, -1, -1]);
    const panel = host.querySelector('[role="tabpanel"]');
    expect(tabs[0]?.getAttribute('aria-controls')).toBe(panel?.id ?? 'absent');
    await act(async () => {
      tabs[0]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    expect(host.querySelector('[data-search-tab="posts"]')?.getAttribute('aria-selected')).toBe('true');
  });

  test('posés sur la surface de l’app, les onglets prennent le ton du thème : lisibles en clair comme en sombre', async () => {
    const host = await mounter.mount(screen('lina', null));
    expect(host.querySelector('[role="tablist"].kit-seg')?.getAttribute('data-tone')).toBe('theme');
  });

  test('« Effacer » l’historique entier se peint à l’encre d’erreur, comme iOS', async () => {
    writeRecentSearches(ME, ['lina']);
    const host = await mounter.mount(screen('', null));
    const clearAll = host.querySelector<HTMLButtonElement>('[data-search-recent-clear]');
    expect(clearAll?.style.color).toBe('var(--color-error)');
    expect(clearAll?.style.outlineColor).toBe('var(--color-ios-brand)');
  });

  test('en sortie, l’écran n’est plus une modale : fermé, il n’est ni atteignable ni lu, et ne tient plus rien inerte (#25904)', async () => {
    const host = await mounter.mount(
      <QueryClientProvider client={appQueryClient}>
        <GlobalSearchScreen initialQuery="" initialTab={null} onClose={noop} />
      </QueryClientProvider>,
    );
    const dialog = host.querySelector<HTMLDialogElement>('dialog[data-global-search]');
    expect(dialog?.hasAttribute('data-layer-motion')).toBe(true);
    expect(dialog?.open).toBe(true);
    await mounter.rerender(
      host,
      <QueryClientProvider client={appQueryClient}>
        <GlobalSearchScreen initialQuery="" initialTab={null} onClose={noop} leaving />
      </QueryClientProvider>,
    );
    expect(dialog?.open).toBe(false);
    expect(dialog?.className).not.toMatch(/(?:^|\s)flex(?:\s|$)/);
  });
});

describe('les résultats paraissent en montée décalée, comme staggeredAppear sur iOS', () => {
  ['messages', 'posts', 'people'].forEach((tab) => {
    test(`onglet ${tab} : la liste monte en décalé`, async () => {
      const host = await mounter.mount(screen('plage', tab));
      expect(host.querySelector('[role="tabpanel"] ul[data-discover-rise]')).not.toBeNull();
    });
  });
});

describe('affiner une requête garde les résultats et signale la relecture', () => {
  const pending = () => new Promise<never>(() => undefined);
  const wait = (ms: number) => act(async () => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const pill = (host: ParentNode) => host.querySelector<HTMLElement>('[data-revalidating-pill]');

  test('personnes : les rangées restent et une pastille de verre annonce la relecture', async () => {
    appQueryClient.setQueryData(['global-search', 'people', 'plage'], [{ id: 'u-ada', username: 'ada', displayName: 'Ada', avatar: null }]);
    void appQueryClient.prefetchQuery({ queryKey: ['global-search', 'people', 'plages'], queryFn: pending });
    const host = await mounter.mount(screen('plage', 'people'));
    expect(host.querySelectorAll('[role="tabpanel"] ul li').length).toBe(1);
    expect(pill(host)?.dataset.revalidatingPill).toBe('hidden');
    mounter.type(host, 'input[type="search"]', 'plages');
    await wait(340);
    expect(host.querySelectorAll('[role="tabpanel"] ul li').length).toBe(1);
    expect(pill(host)?.dataset.revalidatingPill).toBe('shown');
    expect(pill(host)?.querySelector('[role="status"]')?.textContent).toBe('Recherche en cours');
    expect(host.querySelector('[data-search-state="loading"]')).toBeNull();
    appQueryClient.clear();
  });
});

describe('une recherche récente oubliée se replie, comme une rangée iOS', () => {
  const restorers: (() => void)[] = [];
  afterEach(() => {
    installHapticsDriver(null);
    restorers.splice(0).reverse().forEach((restore) => restore());
  });
  const animated = () => {
    const proto = HTMLElement.prototype;
    const ownAnimate = Object.getOwnPropertyDescriptor(proto, 'animate');
    const realMatchMedia = window.matchMedia;
    window.matchMedia = ((query: string) => ({ matches: query.includes('no-preference'), media: query, addEventListener: noop, removeEventListener: noop })) as unknown as typeof window.matchMedia;
    proto.animate = function () {
      return { finished: new Promise<void>(noop), cancel: noop } as unknown as Animation;
    } as typeof proto.animate;
    restorers.push(() => {
      window.matchMedia = realMatchMedia;
      if (ownAnimate === undefined) Reflect.deleteProperty(proto, 'animate');
      else Object.defineProperty(proto, 'animate', ownAnimate);
    });
  };
  const recordCues = (): HapticCue[] => {
    const cues: HapticCue[] = [];
    installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
    return cues;
  };

  test('retirer une entrée : sa rangée sort en se repliant, avec un retour haptique léger', async () => {
    animated();
    const cues = recordCues();
    writeRecentSearches(ME, ['lina', 'deploiement']);
    const host = await mounter.mount(screen('', null));
    await mounter.click(host.querySelector<HTMLButtonElement>('[aria-label="Retirer de l’historique, lina"]'));
    const rows = [...host.querySelectorAll('[data-search-recent] li')];
    expect(rows.length).toBe(2);
    expect(rows[0]?.hasAttribute('data-row-exiting')).toBe(true);
    expect(cues).toEqual(['light']);
  });

  test('tout effacer : la section se replie, et la phrase d’aide n’arrive qu’après', async () => {
    animated();
    const cues = recordCues();
    writeRecentSearches(ME, ['lina']);
    const host = await mounter.mount(screen('', null));
    await mounter.click(host.querySelector<HTMLButtonElement>('[data-search-recent-clear]'));
    expect(host.querySelector('[data-search-recent]')?.hasAttribute('data-row-exiting')).toBe(true);
    expect(host.querySelector('[data-search-state="hint"]')).toBeNull();
    expect(cues).toEqual(['light']);
  });
});

const community = (id: string, name: string, over: Partial<CommunitySummary> = {}): CommunitySummary => ({
  id,
  identifier: id,
  name,
  description: null,
  avatar: null,
  banner: null,
  isPrivate: false,
  createdBy: null,
  memberCount: 2,
  conversationCount: 0,
  ...over,
});

const mine = (communities: readonly CommunitySummary[]) =>
  appQueryClient.setQueryData(communitiesQueryKey(''), { pages: [{ communities, nextOffset: null }], pageParams: [0] });

describe('#25788 — l’onglet Communautés de la recherche générale', () => {
  afterEach(() => appQueryClient.clear());

  test('dernier onglet, ouvert par ?tab=communities', async () => {
    mine([]);
    appQueryClient.setQueryData(communitySearchKey('plage'), []);
    const host = await mounter.mount(screen('plage', 'communities'));
    const tabs = [...host.querySelectorAll('[data-search-tab]')].map((tab) => tab.getAttribute('data-search-tab'));
    expect(tabs.at(-1)).toBe('communities');
    expect(host.querySelector('[data-search-tab="communities"]')?.getAttribute('aria-selected')).toBe('true');
  });

  test('mes communautés puis les publiques, chacune un lien vers son détail', async () => {
    mine([community('c-club', 'Club Plage', { isPrivate: true, memberCount: 1 })]);
    appQueryClient.setQueryData(communitySearchKey('plage'), [community('c-club', 'Club Plage', { isPrivate: true }), community('c-pub', 'Plage publique', { memberCount: 12 })]);
    const host = await mounter.mount(screen('plage', 'communities'));
    const rows = [...host.querySelectorAll<HTMLAnchorElement>('a[data-search-community]')];
    expect(rows.map((row) => row.getAttribute('data-search-community'))).toEqual(['c-club', 'c-pub']);
    expect(rows.map((row) => new URL(row.href).pathname)).toEqual(['/communities/c-club', '/communities/c-pub']);
    expect(rows[0]?.getAttribute('aria-label')).toBe('Club Plage, Privée, 1 membre');
    expect(rows[1]?.getAttribute('aria-label')).toBe('Plage publique, 12 membres');
    expect(rows[0]?.className).toContain('min-h-11');
  });

  test('sans rien en cache, la recherche se dit par des rangées squelettes', async () => {
    mine([]);
    void appQueryClient.prefetchQuery({ queryKey: communitySearchKey('plage'), queryFn: () => new Promise<never>(noop) });
    const host = await mounter.mount(screen('plage', 'communities'));
    const loading = host.querySelector('[data-search-state="loading"]');
    expect(loading?.getAttribute('aria-busy')).toBe('true');
    expect(loading?.querySelectorAll('[data-kit-skeleton]').length).toBeGreaterThan(0);
  });

  test('aucune communauté : le bloc d’état du kit le dit', async () => {
    mine([]);
    appQueryClient.setQueryData(communitySearchKey('plage'), []);
    const host = await mounter.mount(screen('plage', 'communities'));
    const block = host.querySelector('[data-search-state="empty"] [data-kit-state-block]');
    expect(block?.getAttribute('data-kind')).toBe('empty');
    expect(block?.textContent).toContain('Aucune communauté ne correspond');
  });
});

describe('la croix d’effacement entre et sort en mouvement (#18334)', () => {
  test('elle reste peinte et inerte le temps de sa sortie, puis s’en va', async () => {
    const host = await mounter.mount(screen('plage', null));
    const cross = host.querySelector<HTMLButtonElement>('[data-search-clear]');
    const ends: (() => void)[] = [];
    if (cross !== null) cross.animate = (() => ({ finished: new Promise<void>((done) => ends.push(done)), cancel: () => undefined })) as unknown as typeof cross.animate;
    await mounter.click(cross);
    expect(field(host)?.value).toBe('');
    expect(host.querySelector('[data-search-clear]')).toBe(cross);
    expect(cross?.hasAttribute('inert')).toBe(true);
    await act(async () => ends.forEach((done) => done()));
    expect(host.querySelector('[data-search-clear]')).toBeNull();
  });
});

describe('sur grand écran, la recherche est une fenêtre centrée, et son voile la ferme (#18334)', () => {
  const press = (dialog: HTMLDialogElement | null, at: { readonly clientX: number; readonly clientY: number }) =>
    act(async () => void dialog?.dispatchEvent(new MouseEvent('click', { bubbles: true, ...at })));

  test('un toucher hors de la fenêtre ferme, un toucher sur son bord ou dans son contenu ne ferme pas', async () => {
    let closed = 0;
    const host = await mounter.mount(
      <QueryClientProvider client={appQueryClient}>
        <GlobalSearchScreen initialQuery="li" initialTab={null} onClose={() => (closed += 1)} />
      </QueryClientProvider>,
    );
    const dialog = host.querySelector<HTMLDialogElement>('dialog[data-global-search]');
    if (dialog !== null) dialog.getBoundingClientRect = () => new DOMRect(100, 50, 640, 700);
    await press(dialog, { clientX: 101, clientY: 51 });
    await mounter.click(field(host));
    expect(closed).toBe(0);
    await press(dialog, { clientX: 20, clientY: 300 });
    expect(closed).toBe(1);
  });
});

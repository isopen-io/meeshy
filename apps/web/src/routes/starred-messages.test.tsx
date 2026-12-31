import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClientProvider } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { StarredMessageItem } from '@meeshy/shared/types/message-star';

import { fixtureStarredRows, resetStarredFixturesForTests } from '@/lib/api/fixtures-starred';
import { appQueryClient } from '@/lib/api/query-client';
import {
  STARRED_LIST_QUERY_KEY,
  STARRED_MEMBERSHIP_QUERY_KEY,
  type StarredListData,
  type StarredMembership,
} from '@/lib/api/starred-messages-cache';
import { AUTHOR_INK_SURFACES, accentInkStyle } from '@/lib/view/author-ink';
import { contrastRatio } from '@meeshy/shared/utils/author-ink';
import { loadInterfaceCatalog, translate } from '@/lib/i18n-catalog';
import { EXIT_ATTRIBUTE } from '@/lib/view/exit-presence';
import { REORDER_FLIP_DURATION_MS } from '@/lib/view/list-reorder-flip';
import { stubReducedMotion } from '@/test-support/match-media';
import { withAutomaticTranslation } from '@/test-support/automatic-translation';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import StarredMessagesScreen, { StarredMessagesError, StarredSkeleton } from './starred-messages';

/**
 * **L'ÉCRAN DES MESSAGES FAVORIS, MONTÉ EN ENTIER** (#7286, second lot) — les
 * quatre états, le cache d'abord, le Prisme, le placeholder, le tap et le
 * retrait. Servi en fixtures par `fixtures-starred.ts` : trois étoiles, la plus
 * récente d'abord — `m1` (anglais traduit en français), `m-amina` (conversation
 * directe) et le témoin FLOUTÉ de la salle protégée (placeholder).
 *
 * `appQueryClient` : le client que le geste écrit — un client local ne verrait
 * pas le retrait.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/me/starred-messages' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let mounted: { readonly container: HTMLDivElement; readonly root: Root } | null = null;

afterEach(() => {
  act(() => mounted?.root.unmount());
  mounted?.container.remove();
  mounted = null;
  appQueryClient.clear();
  resetStarredFixturesForTests();
});

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 40));
  });

function mountNow(): HTMLDivElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted = { container, root };
  act(() => {
    root.render(
      <QueryClientProvider client={appQueryClient}>
        <StarredMessagesScreen />
      </QueryClientProvider>,
    );
  });
  return container;
}

const listOf = (items: readonly StarredMessageItem[]): StarredListData => ({
  pages: [{ items, pagination: { limit: 20, hasMore: false, nextCursor: null } }],
  pageParams: [undefined],
});

/** Les lignes de la liste : celle qui achève sa sortie (#18324) n'en est déjà plus une. */
const rowIds = (el: HTMLElement): readonly string[] =>
  Array.from(el.querySelectorAll(`[data-starred-row]:not([${EXIT_ATTRIBUTE}])`)).map((row) => row.getAttribute('data-starred-row') ?? '');

const row = (el: HTMLElement, id: string) => el.querySelector(`[data-starred-row="${id}"]`);

describe('les quatre états', () => {
  test('CHARGEMENT — cache vide : le squelette, annoncé occupé, avant toute réponse', () => {
    const el = mountNow();
    expect(el.querySelector('#contenu')?.getAttribute('aria-busy')).toBe('true');
    expect(rowIds(el)).toEqual([]);
  });

  test('PEUPLÉ — les favoris servis, la plus récente étoile d’abord', async () => {
    const el = mountNow();
    await settle();
    expect(rowIds(el)).toEqual(['m1', 'm-amina', 'prot-2', 'arch-12']);
    expect(el.querySelector('#contenu')?.hasAttribute('aria-busy')).toBe(false);
  });

  test('VIDE — l’état qui apprend le geste, et mène aux conversations', () => {
    appQueryClient.setQueryData(STARRED_LIST_QUERY_KEY, listOf([]));
    const el = mountNow();
    expect(el.querySelector('[data-starred-empty]')?.textContent).toContain('Ajouter aux favoris');
    expect(el.querySelector('[data-starred-empty] [data-kit-state-block] button[data-kit-button]')?.textContent).toContain(translate('fr', 'starred.messages.empty.cta'));
    expect(el.querySelector('[role="alert"]')).toBeNull();
  });

  test('ERREUR — la panne et le hors-ligne se disent autrement, et « Réessayer » reste', () => {
    const panne = renderToStaticMarkup(<StarredMessagesError online onRetry={() => undefined} />);
    const horsLigne = renderToStaticMarkup(<StarredMessagesError online={false} onRetry={() => undefined} />);
    expect(panne).toContain('Impossible de charger vos messages favoris');
    expect(horsLigne).toContain('Vos messages favoris s’afficheront à la reconnexion.');
    expect(panne).toContain('role="alert"');
    expect(panne).toContain('Réessayer');
    expect(horsLigne).toContain('Réessayer');
  });

  test('CACHE D’ABORD — une liste en cache, même PÉRIMÉE et relue en fond, se peint à la PREMIÈRE image, sans squelette', async () => {
    appQueryClient.setQueryData(STARRED_LIST_QUERY_KEY, listOf(fixtureStarredRows().slice(0, 1)), { updatedAt: Date.now() - 60 * 60_000 });
    const el = mountNow();
    expect(appQueryClient.getQueryState(STARRED_LIST_QUERY_KEY)?.fetchStatus).toBe('fetching');
    expect(el.querySelector('#contenu')?.hasAttribute('aria-busy')).toBe(false);
    expect(rowIds(el)).toEqual(['m1']);
    await settle();
    expect(rowIds(el)).toEqual(['m1', 'm-amina', 'prot-2', 'arch-12']);
  });
});

describe('le chargement à cache vide', () => {
  test('chaque ligne fantôme est une carte du kit à reflet, sans pulsation hors jetons', () => {
    const html = renderToStaticMarkup(<StarredSkeleton count={3} />);
    expect((html.match(/data-kit-skeleton=""/g) ?? []).length).toBe(3);
    expect(html).toContain('data-shape="card"');
    expect(html).not.toContain('animate-pulse');
  });
});

describe('une ligne', () => {
  describe('traduction automatique choisie (#26314)', () => {
    withAutomaticTranslation();
    test('l’extrait de `m1` (écrit en anglais) se lit en FRANÇAIS, langue dite', async () => {
    const el = mountNow();
    await settle();
    const extrait = row(el, 'm1')?.querySelector('[data-starred-excerpt]');
    expect(extrait?.textContent).toBe('Bonjour ! Est-ce que le déploiement a fini cette nuit ?');
    expect(extrait?.getAttribute('lang')).toBe('fr');
    });
  });

  test('par défaut, l’extrait de `m1` reste dans sa langue d’origine, langue dite', async () => {
    const el = mountNow();
    await settle();
    expect(row(el, 'm1')?.querySelector('[data-starred-excerpt]')?.getAttribute('lang')).toBe('en');
  });

  test('l’auteur, la date, et le nom de la conversation — celui du PAIR pour une directe', async () => {
    const el = mountNow();
    await settle();
    const directe = row(el, 'm-amina');
    expect(directe?.textContent).toContain('Amina Diallo');
    expect(directe?.querySelector('time')?.getAttribute('datetime')).not.toBeNull();
    expect(directe?.querySelector('[data-starred-conversation]')?.textContent).toBe('Amina Diallo');
    expect(row(el, 'm1')?.querySelector('[data-starred-conversation]')?.textContent).toBe('Équipe déploiement');
  });

  test('un message PROTÉGÉ est un placeholder : ni son texte ni son sens n’atteignent le DOM', async () => {
    const el = mountNow();
    await settle();
    expect(row(el, 'prot-2')?.querySelector('[data-starred-excerpt]')?.getAttribute('data-starred-excerpt')).toBe('protected');
    expect(el.textContent).not.toContain('4817');
    expect(el.textContent).not.toContain('coffre');
  });

  test('la barre porte l’accent de SA conversation', async () => {
    const el = mountNow();
    await settle();
    const barre = (id: string) => row(el, id)?.querySelector<HTMLElement>('[data-starred-accent]')?.style.backgroundColor ?? '';
    expect(barre('m1')).not.toBe('');
    expect(barre('m1')).not.toBe(barre('m-amina'));
  });

  test('l’auteur et le nom de la conversation portent l’accent de leur rangée, comme iOS, rapproché de l’encre ce qu’il faut', async () => {
    const el = mountNow();
    await settle();
    const accent = row(el, 'm1')?.querySelector<HTMLElement>('[data-starred-accent]')?.style.backgroundColor ?? '';
    const inks = accentInkStyle(accent) as Record<string, string>;
    for (const part of ['[data-starred-author]', '[data-starred-conversation-line]']) {
      const name = row(el, 'm1')?.querySelector<HTMLElement>(part);
      for (const ink of ['--author-ink-light', '--author-ink-dark']) expect(name?.style.getPropertyValue(ink)).toBe(inks[ink] ?? 'absente');
    }
  });

  /** #10664 — l'accent PERSONNEL de la conversation (cache), « Automatique » = l'accent calculé. */
  test('la barre prend l’accent CHOISI de sa conversation, et le calculé quand le choix est « Automatique »', async () => {
    const chosen = { id: 'c-deploiement', userPreferences: [{ appearance: { v: 1, background: { kind: 'signature' }, accent: 'corail', animate: true } }] };
    const auto = { id: 'c-amina', userPreferences: [{ appearance: { v: 1, background: { kind: 'signature' }, accent: null, animate: true } }] };
    appQueryClient.setQueryData(['conversations'], {
      pages: [{ conversations: [chosen, auto], pagination: { limit: 30, offset: 0, total: 2, hasMore: false }, cursorPagination: { limit: 30, hasMore: false, nextCursor: null } }],
      pageParams: [undefined],
    });
    const el = mountNow();
    await settle();
    const barre = (id: string) => row(el, id)?.querySelector<HTMLElement>('[data-starred-accent]')?.style.backgroundColor ?? '';
    expect(barre('m1').toLowerCase()).toBe('#f38b7b');
    expect(barre('m-amina')).not.toBe('#f38b7b');
  });

  /**
   * #7420 — le toucher ouvre la conversation SUR le message mis en favori, comme
   * `StarredMessagesView.navigate(to:)` iOS : l'adresse le nomme (`?message=`),
   * le fil s'y ancre et le met en évidence, même plus ancien que ses pages.
   */
  test('le TAP ouvre la conversation SUR le message', async () => {
    const el = mountNow();
    await settle();
    expect(row(el, 'm1')?.querySelector('a[data-starred-open]')?.getAttribute('href')).toBe('/c/c-deploiement?message=m1');
    expect(row(el, 'm-amina')?.querySelector('a[data-starred-open]')?.getAttribute('href')).toBe('/c/c-amina?message=m-amina');
    expect(row(el, 'arch-12')?.querySelector('a[data-starred-open]')?.getAttribute('href')).toBe('/c/c-archives?message=arch-12');
  });
});

describe('retirer DEPUIS l’écran', () => {
  test('la ligne part sur-le-champ, l’étoile du fil s’éteint, et le retrait s’annonce', async () => {
    appQueryClient.setQueryData<StarredMembership>(STARRED_MEMBERSHIP_QUERY_KEY, {
      m1: '2026-09-22T09:00:00.000Z',
      'm-amina': '2026-09-22T08:00:00.000Z',
    });
    const el = mountNow();
    await settle();

    const bouton = row(el, 'm-amina')?.querySelector<HTMLButtonElement>('button[data-starred-remove]');
    expect(bouton?.getAttribute('aria-label')).toBe('Retirer le message de Amina Diallo des favoris');
    await act(async () => {
      bouton?.click();
    });
    expect(rowIds(el)).toEqual(['m1', 'prot-2', 'arch-12']);
    await settle();

    expect(rowIds(el)).toEqual(['m1', 'prot-2', 'arch-12']);
    expect(appQueryClient.getQueryData<StarredMembership>(STARRED_MEMBERSHIP_QUERY_KEY)).toEqual({ m1: '2026-09-22T09:00:00.000Z' });
    expect(el.querySelector('[role="status"]')?.textContent).toBe('Retiré des favoris');
    const pill = el.querySelector('.thread-notice-pill');
    expect(pill?.textContent).toBe('Retiré des favoris');
    expect(pill?.closest('[aria-hidden]')).not.toBeNull();
    expect(fixtureStarredRows().map((line) => line.message.id)).toEqual(['m1', 'prot-2', 'arch-12']);
  });

  test('le dernier retiré laisse l’état VIDE, jamais une liste muette', async () => {
    appQueryClient.setQueryData(STARRED_LIST_QUERY_KEY, listOf(fixtureStarredRows().slice(0, 1)));
    const el = mountNow();
    await act(async () => {
      row(el, 'm1')?.querySelector<HTMLButtonElement>('button[data-starred-remove]')?.click();
    });
    expect(el.querySelector('[data-starred-empty]')).not.toBeNull();
  });
});

describe('la ligne retirée sort en mouvement (#18324)', () => {
  type Played = { readonly id: string | null; readonly frames: readonly Keyframe[] };
  const withHeldAnimations = async (body: (played: readonly Played[]) => Promise<void>) => {
    const proto = HTMLElement.prototype;
    const own = Object.getOwnPropertyDescriptor(proto, 'animate');
    const played: Played[] = [];
    proto.animate = function hold(this: HTMLElement, frames: Keyframe[]) {
      played.push({ id: this.getAttribute('data-starred-row'), frames });
      return { finished: new Promise(() => undefined), cancel: () => undefined };
    } as unknown as typeof proto.animate;
    try {
      await body(played);
    } finally {
      if (own === undefined) Reflect.deleteProperty(proto, 'animate');
      else Object.defineProperty(proto, 'animate', own);
    }
  };
  const remove = (el: HTMLElement, id: string) =>
    act(async () => {
      row(el, id)?.querySelector<HTMLButtonElement>('button[data-starred-remove]')?.click();
    });

  test('elle s’efface sur place, inerte, pendant que les suivantes remontent', async () => {
    await withHeldAnimations(async (played) => {
      const el = mountNow();
      await settle();
      const suivante = row(el, 'prot-2') as HTMLElement;
      suivante.getBoundingClientRect = () => new DOMRect(16, rowIds(el).includes('m-amina') ? 280 : 140, 358, 120);
      await remove(el, 'm-amina');
      const leaving = row(el, 'm-amina') as HTMLElement;
      expect(leaving.hasAttribute(EXIT_ATTRIBUTE)).toBe(true);
      expect(leaving.hasAttribute('inert')).toBe(true);
      expect(leaving.style.position).toBe('absolute');
      expect(played.filter(({ id }) => id === 'prot-2').length).toBe(1);
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, REORDER_FLIP_DURATION_MS * 2 + 40));
      });
      expect(row(el, 'm-amina')).toBeNull();
    });
  });

  test('la dernière s’efface aussi, l’état vide déjà là', async () => {
    await withHeldAnimations(async () => {
      appQueryClient.setQueryData(STARRED_LIST_QUERY_KEY, listOf(fixtureStarredRows().slice(0, 1)));
      const el = mountNow();
      await remove(el, 'm1');
      expect(el.querySelector('[data-starred-empty]')).not.toBeNull();
      expect(row(el, 'm1')?.hasAttribute(EXIT_ATTRIBUTE)).toBe(true);
    });
  });

  test('sous « Réduire les animations », elle part tout de suite', async () => {
    const rendre = stubReducedMotion(true);
    try {
      const el = mountNow();
      await settle();
      await remove(el, 'm-amina');
      expect(row(el, 'm-amina')).toBeNull();
    } finally {
      rendre();
    }
  });
});

describe('« Tout retirer » derrière le ⋯ de l’en-tête, comme iOS', () => {
  const more = (el: HTMLElement) => el.querySelector<HTMLButtonElement>('header button[aria-label="Plus"]');

  test('le ⋯ n’existe pas sur une liste vide', () => {
    appQueryClient.setQueryData(STARRED_LIST_QUERY_KEY, listOf([]));
    const el = mountNow();
    expect(more(el)).toBeNull();
  });

  test('le ⋯ ouvre un menu à une ligne destructive, qui vide la liste sur-le-champ', async () => {
    const el = mountNow();
    await settle();
    const button = more(el);
    expect(button?.getAttribute('aria-haspopup')).toBe('menu');
    await act(async () => {
      button?.click();
    });
    const item = document.body.querySelector<HTMLButtonElement>('[role="menu"] [role="menuitem"]');
    expect(item?.textContent).toBe('Tout retirer');
    await act(async () => {
      item?.click();
    });
    expect(rowIds(el)).toEqual([]);
    expect(document.body.querySelector('[role="menu"]')).toBeNull();
    await settle();
    expect(el.querySelector('[data-starred-empty]')).not.toBeNull();
    expect(fixtureStarredRows()).toEqual([]);
  });
});

describe('le nom de l’auteur et celui de la conversation se lisent sur la carte', () => {
  test('à 4,5:1 au moins, en clair et en sombre, sans transparence qui les éteigne', async () => {
    const container = mountNow();
    await settle();
    const names = [...container.querySelectorAll<HTMLElement>('[data-starred-author], [data-starred-conversation-line]')];
    expect(names.length).toBeGreaterThanOrEqual(6);
    for (const name of names) {
      expect(name.classList.contains('author-ink')).toBe(true);
      expect([name.style.color, name.style.opacity]).toEqual(['', '']);
      for (const scheme of ['light', 'dark'] as const) {
        expect(contrastRatio(name.style.getPropertyValue(`--author-ink-${scheme}`), AUTHOR_INK_SURFACES[scheme].card)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

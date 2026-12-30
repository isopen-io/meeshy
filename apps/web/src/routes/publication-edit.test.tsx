import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, test } from 'bun:test';
import { QueryClientProvider } from '@tanstack/react-query';

import type { FeedPost } from '@/lib/api/feed-pages';
import { postQueryKey } from '@/lib/api/publication-detail';
import { appQueryClient } from '@/lib/api/query-client';
import { buildStoryCanvasEffectsPages } from '@/lib/stories/story-document';
import { newTextLayer } from '@/lib/stories/studio-text';
import { PublicationEditView } from '@/routes/publication-edit';
import { layerMarkerOf } from '@/lib/view/layer-entry';
import { ROUTES } from '@/routes/route-table';
import { VIEWER_ID, flush, publishButton, registerStudioBench } from '@/test-support/story-studio-bench';

/**
 * **L'ADRESSE `/posts/:id/edit`** (#9317) — elle lit la publication
 * CACHE-FIRST (la carte du fil ou le détail déjà en cache : aucun squelette)
 * et l'ouvre dans le studio ; une publication que le studio ne sait pas
 * porter (texte seul) s'ouvre dans la feuille de texte, comme avant.
 */

registerStudioBench();

const roots: Array<{ readonly root: Root; readonly container: HTMLDivElement }> = [];

afterEach(() => {
  act(() => roots.splice(0).forEach(({ root, container }) => {
    root.unmount();
    container.remove();
  }));
  appQueryClient.removeQueries({ queryKey: ['posts'] });
});

const cached = (post: FeedPost): FeedPost => {
  appQueryClient.setQueryData(postQueryKey(post.id), post);
  return post;
};

const mountAt = (postId: string): HTMLDivElement => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push({ root, container });
  act(() => root.render(
    <QueryClientProvider client={appQueryClient}>
      <PublicationEditView postId={postId} />
    </QueryClientProvider>,
  ));
  return container;
};

/** Compte les sorties sans les laisser naviguer : `back()` ne fait que compter, `replaceState` compte et passe. */
type HistorySpy = { readonly backs: number; readonly replaces: readonly string[] };
function spyHistory(): HistorySpy {
  const originalBack = window.history.back.bind(window.history);
  const originalReplace = window.history.replaceState.bind(window.history);
  let backs = 0;
  const replaces: string[] = [];
  window.history.back = () => {
    backs += 1;
  };
  window.history.replaceState = (data: unknown, unused: string, url?: string | URL | null) => {
    if (typeof url === 'string') replaces.push(url);
    originalReplace(data, unused, url);
  };
  const spy: HistorySpy = {
    get backs() {
      return backs;
    },
    get replaces() {
      return replaces;
    },
  };
  (spy as { restore?: () => void }).restore = () => {
    window.history.back = originalBack;
    window.history.replaceState = originalReplace;
  };
  return spy;
}
function restoreHistory(spy: HistorySpy): void {
  (spy as { restore?: () => void }).restore?.();
}

/** Pose `navigation.canGoBack` — la lecture que `currentHistory()` fait de l’entrée précédente. */
function setCanGoBack(value: boolean | undefined): void {
  Object.defineProperty(window, 'navigation', { configurable: true, value: value === undefined ? undefined : { canGoBack: value } });
}

const withScene = (id: string): FeedPost => ({
  id,
  type: 'POST',
  createdAt: '2026-10-01T10:00:00.000Z',
  author: { id: VIEWER_ID },
  storyEffects: buildStoryCanvasEffectsPages([{ id: 'page-1', texts: [{ ...newTextLayer({ id: 'text-1', language: 'fr' }), text: 'Une scène' }] }], null),
  media: [],
});

describe('PublicationEditView — /posts/:id/edit (#9317)', () => {
  test('l’adresse est déclarée, et PRIVÉE comme toute composition', async () => {
    expect(ROUTES.postEdit.pattern).toBe('/posts/$post/edit');
    const { resolveRouteAccess } = await import('@/lib/session-guard');
    expect(resolveRouteAccess({ sessionStatus: 'anonymous', source: 'gateway', routeKey: 'postEdit' })).toBe('redirect-login');
  });

  test('une publication EN CACHE s’ouvre aussitôt dans le studio, sans squelette — la capsule dit « Enregistrer »', async () => {
    const post = cached(withScene('p-cache'));
    const el = mountAt(post.id);
    await flush(() => publishButton(el) !== null);
    expect(el.querySelector('[data-story-studio]')).not.toBeNull();
    expect(publishButton(el)?.textContent).toBe('Enregistrer');
  });

  test('un post de TEXTE seul s’ouvre dans la feuille de texte', async () => {
    const post = cached({ ...withScene('p-texte'), content: 'Juste du texte', storyEffects: null });
    mountAt(post.id);
    await flush(() => document.querySelector('[data-publication-edit-sheet]') !== null);
    expect(document.querySelector<HTMLTextAreaElement>('[data-publication-edit-field]')?.value).toBe('Juste du texte');
  });

  test('l’entrée précédente est EXTERNE : Enregistrer/Annuler remplacent l’adresse par le détail, sans history.back() (#18321)', async () => {
    const post = cached(withScene('p-externe'));
    const el = mountAt(post.id);
    await flush(() => publishButton(el) !== null);
    const history = spyHistory();
    setCanGoBack(false);
    window.history.pushState(null, '', '/feed');
    act(() => {
      el.querySelector<HTMLButtonElement>('[data-story-retouch-cancel]')?.click();
    });
    expect(history.backs).toBe(0);
    expect(history.replaces).toEqual([`/post/${post.id}`]);
    restoreHistory(history);
    setCanGoBack(undefined);
  });

  test('l’entrée précédente est Meeshy : un seul history.back(), aucune adresse remplacée (#18321)', async () => {
    const post = cached(withScene('p-meeshy'));
    const el = mountAt(post.id);
    await flush(() => publishButton(el) !== null);
    const history = spyHistory();
    setCanGoBack(true);
    window.history.pushState(null, '', '/feed');
    act(() => {
      el.querySelector<HTMLButtonElement>('[data-story-retouch-cancel]')?.click();
    });
    expect(history.backs).toBe(1);
    expect(history.replaces).toEqual([]);
    restoreHistory(history);
    setCanGoBack(undefined);
  });

  const closeFallbackSheet = async (id: string): Promise<{ readonly entries: readonly (string | null)[]; readonly replaced: string | undefined }> => {
    const post = cached({ ...withScene(id), content: 'Juste du texte', storyEffects: null });
    mountAt(post.id);
    await flush(() => document.querySelector('[data-publication-edit-sheet]') !== null);
    const entries: (string | null)[] = [];
    const history = spyHistory();
    window.history.back = () => {
      entries.push(layerMarkerOf(window.history.state) === null ? null : 'couche');
      window.history.replaceState(null, '');
      setTimeout(() => window.dispatchEvent(new PopStateEvent('popstate')), 0);
    };
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-publication-edit-cancel]')?.click();
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    restoreHistory(history);
    return { entries, replaced: history.replaces.at(-1) };
  };

  test('la feuille de repli rend d’abord son entrée, puis l’écran recule vers Meeshy, une fois chacun (#18321)', async () => {
    setCanGoBack(true);
    const { entries } = await closeFallbackSheet('p-repli');
    expect(entries).toEqual(['couche', null]);
    expect(document.querySelector('[data-publication-edit-sheet]')).toBeNull();
    setCanGoBack(undefined);
  });

  test('la feuille de repli ouverte depuis un autre site laisse sa place à la publication (#18321)', async () => {
    setCanGoBack(false);
    const { entries, replaced } = await closeFallbackSheet('p-repli-externe');
    expect(entries).toEqual(['couche']);
    expect(replaced).toBe('/post/p-repli-externe');
    setCanGoBack(undefined);
  });

  test('au repos, Annuler et Enregistrer ne figent aucune opacité en ligne : le voile d’appui réduit joue sous « Réduire les animations » (#18326)', async () => {
    const post = cached({ ...withScene('p-voile'), content: 'Juste du texte', storyEffects: null });
    mountAt(post.id);
    await flush(() => document.querySelector('[data-publication-edit-sheet]') !== null);
    const field = document.querySelector<HTMLTextAreaElement>('[data-publication-edit-field]');
    act(() => {
      if (field === null) return;
      field.value = 'Un autre texte';
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const cancel = document.querySelector<HTMLButtonElement>('[data-publication-edit-cancel]');
    const save = document.querySelector<HTMLButtonElement>('[data-publication-edit-save]');
    expect(save?.disabled).toBe(false);
    expect(cancel?.style.opacity).toBe('');
    expect(save?.style.opacity).toBe('');
  });
});

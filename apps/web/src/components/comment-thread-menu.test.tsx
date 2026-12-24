import { QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { resetFixtureCommentsForTests } from '@/lib/api/fixtures-comments';
import type { FeedPost } from '@/lib/api/feed-pages';
import { APP_PREFERENCES_QUERY_KEY } from '@/lib/api/me-keys';
import { postQueryKey } from '@/lib/api/publication-detail';
import { loadCommentRepliesAction } from '@/lib/api/query';
import { appQueryClient } from '@/lib/api/query-client';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import type { StoryPlaybackStory } from '@/lib/stories/playback';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CommentThread } from './comment-thread';

/**
 * LE MENU « … » AU NIVEAU DU FIL (#8734) — la rangée rend le geste, le FIL
 * l'exécute et en ANNONCE l'issue : la rangée n'a pas de région vivante, et
 * « Texte copié » ou « Signalement envoyé » ne se voient nulle part sans elle.
 * Le même fil sert le détail d'une publication, la feuille des stories et
 * celle des Réels (`PublicationCommentsSheet` monte `CommentThread`).
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const navigatorWithClipboard = navigator as Navigator & { clipboard?: { writeText: (text: string) => Promise<void> } };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let container: HTMLDivElement | null = null;
let root: Root | null = null;

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  appQueryClient.clear();
  resetFixtureCommentsForTests();
});

async function mountThread(postId: string): Promise<HTMLDivElement> {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(
      <QueryClientProvider client={appQueryClient}>
        <CommentThread postId={postId} />
      </QueryClientProvider>,
    );
  });
  await settle();
  return container;
}

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
}

const pick = async (host: HTMLElement, rowId: string, gesture: string) => {
  await act(async () => host.querySelector<HTMLButtonElement>(`[data-comment-row="${rowId}"] [data-comment-gesture="more"]`)?.click());
  await act(async () => document.querySelector<HTMLButtonElement>(`[data-comment-menu] [data-comment-gesture="${gesture}"]`)?.click());
  await settle();
};

/** « Imager » vit dans le rail de la rangée, en icône (#16541). */
const railImage = async (host: HTMLElement, rowId: string) => {
  await act(async () => host.querySelector<HTMLButtonElement>(`[data-comment-row="${rowId}"] [data-comment-rail-image]`)?.click());
  await settle();
};

const notice = (host: HTMLElement) => host.querySelector('[data-comments-announce]')?.textContent ?? '';

/** La facette « Composition » s'ouvre sous « Contenu » (#25965). */
const openComposition = async () => {
  for (let attempt = 0; attempt < 20 && document.querySelector('[data-export-section="content"]') === null; attempt += 1) await settle();
  await act(async () => document.querySelector<HTMLElement>('[data-export-section="content"]')?.click());
  await act(async () => document.querySelector<HTMLElement>('[data-export-facet="compose"]')?.click());
};

describe('le fil exécute le menu « … » et en annonce l’issue', () => {
  test('« Copier » écrit le texte affiché dans le presse-papiers, et le dit', async () => {
    appQueryClient.setQueryData(APP_PREFERENCES_QUERY_KEY, { translationDisplay: 'translated' });
    const written: string[] = [];
    const previous = navigatorWithClipboard.clipboard;
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text: string) => void written.push(text) },
    });
    try {
      const host = await mountThread('st-amie-2');
      await pick(host, 'cm-st-2', 'copy');
      expect(written).toEqual(['C’est quel lac ?']);
      expect(notice(host)).toBe('Texte copié');
    } finally {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: previous });
    }
  });

  test('« Signaler » part avec son motif, et l’envoi s’annonce', async () => {
    const host = await mountThread('st-amie-2');
    await pick(host, 'cm-st-1', 'report');
    await act(async () => document.querySelector<HTMLButtonElement>('[data-report-reason="spam"]')?.click());
    await settle();
    expect(notice(host)).toBe('Signalement envoyé');
  });

  test('le commentaire d’un autre n’offre ni « Modifier » ni « Supprimer », le sien pas « Signaler »', async () => {
    const host = await mountThread('post-text-rank2');
    const entriesOf = async (rowId: string) => {
      await act(async () => host.querySelector<HTMLButtonElement>(`[data-comment-row="${rowId}"] [data-comment-gesture="more"]`)?.click());
      const found = [...document.querySelectorAll('[data-comment-menu]:not([data-leaving]) [role="menuitem"]')].map((element) => element.getAttribute('data-comment-gesture'));
      await act(async () => host.querySelector<HTMLButtonElement>(`[data-comment-row="${rowId}"] [data-comment-gesture="more"]`)?.click());
      return found;
    };
    expect(await entriesOf('cm-r2-0')).toEqual(['copy', 'edit', 'delete']);
    expect(await entriesOf('cm-r2-3')).toEqual(['copy', 'image-replies', 'report']);
  });
});

describe('les réponses à joindre à la carte d’une racine', () => {
  test('lues même quand le fil est replié — la caisse les garde pour le dépliage', async () => {
    const replies = await loadCommentRepliesAction('post-text-rank2', 'cm-r2-3');
    expect(replies.map((reply) => reply.id)).toEqual(['cm-r2-3-a', 'cm-r2-3-b']);
  });
});

describe('le commentaire d’un POST compose sa carte (#9687)', () => {
  const seedPost = (type: string) =>
    appQueryClient.setQueryData<FeedPost>(postQueryKey('post-text-rank2'), {
      id: 'post-text-rank2',
      type,
      createdAt: '2026-09-28T10:00:00.000Z',
      content: 'Le post',
      author: { id: 'u-author', username: 'author', displayName: 'Auteur' },
      media: [],
      visibility: 'PUBLIC',
    });

  const entriesOf = async (host: HTMLElement, rowId: string) => {
    await act(async () => host.querySelector<HTMLButtonElement>(`[data-comment-row="${rowId}"] [data-comment-gesture="more"]`)?.click());
    const found = [...document.querySelectorAll('[data-comment-menu] [role="menuitem"]')].map((element) => element.getAttribute('data-comment-gesture'));
    await act(async () => host.querySelector<HTMLButtonElement>(`[data-comment-row="${rowId}"] [data-comment-gesture="more"]`)?.click());
    return found;
  };

  test('« Imager » (l’icône du rail) ouvre l’atelier sur « Post + commentaire »', async () => {
    seedPost('POST');
    const host = await mountThread('post-text-rank2');
    expect(await entriesOf(host, 'cm-r2-3')).toEqual(['copy', 'report']);
    await railImage(host, 'cm-r2-3');
    await openComposition();
    expect(document.querySelector('[data-export-compose-mode="postAndComment"]')?.getAttribute('aria-checked')).toBe('true');
  });

  test('« Imager rapide » sans format par défaut ouvre l’atelier comme le toucher (#25596)', async () => {
    seedPost('POST');
    const host = await mountThread('post-text-rank2');
    const target = host.querySelector<HTMLButtonElement>('[data-comment-row="cm-r2-3"] [data-comment-rail-image]');
    await act(async () => target?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ContextMenu', bubbles: true, cancelable: true })));
    await openComposition();
    expect(document.querySelector('[data-export-compose-mode="postAndComment"]')?.getAttribute('aria-checked')).toBe('true');
  });

  test('une STORY connue compose comme un post, comme iOS : un seul « Imager », sans « avec les réponses »', async () => {
    seedPost('STORY');
    const host = await mountThread('post-text-rank2');
    expect(await entriesOf(host, 'cm-r2-3')).toEqual(['copy', 'report']);
    expect(host.querySelector('[data-comment-row="cm-r2-3"] [data-comment-rail-image]')).not.toBeNull();
  });
});

describe('le commentaire de la STORY que le lecteur joue compose sa carte, son visuel en héros (#13922)', () => {
  const story: StoryPlaybackStory = {
    id: 'post-text-rank2',
    createdAt: new Date(Date.now() - 3_600_000).toISOString(),
    content: 'Le lac',
    author: { id: 'u-author', username: 'author', displayName: 'Auteur' },
    media: [{ id: 'st-photo', fileUrl: '/lac.jpg', mimeType: 'image/jpeg', width: 1080, height: 1920 }],
    visibility: 'PUBLIC',
  };

  const mountStoryThread = async (played: StoryPlaybackStory): Promise<HTMLDivElement> => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(
        <QueryClientProvider client={appQueryClient}>
          <CommentThread postId={played.id} story={played} />
        </QueryClientProvider>,
      );
    });
    await settle();
    return container;
  };

  const openImager = async (host: HTMLElement) => {
    await railImage(host, 'cm-r2-3');
    await openComposition();
  };

  test('« Imager » ouvre l’atelier sur « Post + commentaire » : la story en tête, comme `StoryCommentRowView`', async () => {
    const host = await mountStoryThread(story);
    await act(async () => host.querySelector<HTMLButtonElement>('[data-comment-row="cm-r2-3"] [data-comment-gesture="more"]')?.click());
    const entries = [...document.querySelectorAll('[data-comment-menu] [role="menuitem"]')].map((element) => element.getAttribute('data-comment-gesture'));
    await act(async () => host.querySelector<HTMLButtonElement>('[data-comment-row="cm-r2-3"] [data-comment-gesture="more"]')?.click());
    expect(entries).toEqual(['copy', 'report']);
    await openImager(host);
    expect(document.querySelector('[data-export-compose-mode="postAndComment"]')?.getAttribute('aria-checked')).toBe('true');
  });

  test('une story réservée à ses amis ne se fige pas en tête, et l’atelier le dit', async () => {
    const host = await mountStoryThread({ ...story, visibility: 'FRIENDS' });
    await openImager(host);
    expect(document.querySelector('[data-export-compose-mode="postAndComment"]')).toBeNull();
    expect(document.querySelector('[data-export-compose-withheld]')).not.toBeNull();
  });
});

describe('le menu ⋯ d’un commentaire entre et sort en mouvement', () => {
  test('ouvert, il porte le mouvement des calques ; refermé, il sort avant de quitter le document', async () => {
    const host = await mountThread('st-amie-2');
    const more = () => host.querySelector<HTMLButtonElement>('[data-comment-row="cm-st-2"] [data-comment-gesture="more"]');
    await act(async () => more()?.click());
    expect(document.querySelector('[data-comment-menu]')?.hasAttribute('data-layer-motion')).toBe(true);
    await act(async () => more()?.click());
    expect(more()?.getAttribute('aria-expanded')).toBe('false');
    expect(document.querySelector('[data-comment-menu]')?.hasAttribute('data-leaving')).toBe(true);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 260));
    });
    expect(document.querySelector('[data-comment-menu]')).toBeNull();
  });
});

describe('l’issue du menu ⋯ se VOIT, et chaque geste se redit', () => {
  test('« Texte copié » s’affiche en pastille, pas seulement pour le lecteur d’écran', async () => {
    const previous = navigatorWithClipboard.clipboard;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => undefined } });
    try {
      const host = await mountThread('st-amie-2');
      await pick(host, 'cm-st-2', 'copy');
      const region = host.querySelector<HTMLElement>('[data-comments-announce]');
      expect(region?.textContent).toBe('Texte copié');
      expect(region?.className).not.toContain('sr-only');
      expect(region?.getAttribute('data-announce-tone')).toBe('neutral');
      expect(region?.closest('section')?.className).toContain('relative');
    } finally {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: previous });
    }
  });

  test('un échec de copie se dit dans le ton d’erreur', async () => {
    const previous = navigatorWithClipboard.clipboard;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => Promise.reject(new Error('refus')) } });
    const execCommand = document.execCommand;
    document.execCommand = () => false;
    try {
      const host = await mountThread('st-amie-2');
      await pick(host, 'cm-st-2', 'copy');
      const region = host.querySelector<HTMLElement>('[data-comments-announce]');
      expect(region?.textContent).toBe('Impossible de copier le texte');
      expect(region?.getAttribute('data-announce-tone')).toBe('error');
    } finally {
      document.execCommand = execCommand;
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: previous });
    }
  });

  test('l’annonce s’efface d’elle-même, et un second Copier la redit', async () => {
    const previous = navigatorWithClipboard.clipboard;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => undefined } });
    try {
      const host = await mountThread('st-amie-2');
      await pick(host, 'cm-st-2', 'copy');
      expect(notice(host)).toBe('Texte copié');
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 1600));
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 250));
      });
      expect(notice(host)).toBe('');
      await pick(host, 'cm-st-2', 'copy');
      expect(notice(host)).toBe('Texte copié');
    } finally {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: previous });
    }
  });
});

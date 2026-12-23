import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { appQueryClient } from '@/lib/api/query-client';
import { loadSceneExportCatalog } from '@/lib/i18n-scene-export-catalog';
import { sessionStore, type AuthenticatedSession } from '@/lib/api/session';
import { createRouter, navigate } from '@/lib/router';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import PostDetailScreen from './post';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

const ACCOUNT = {
  status: 'authenticated',
  token: 'jwt',
  sessionToken: 's',
  expiresAt: Number.MAX_SAFE_INTEGER,
  user: { id: 'u-moi', username: 'moi', displayName: 'Moi' },
} as unknown as AuthenticatedSession;

beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/post/post-scene-text' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  sessionStore.setState({ session: { status: 'anonymous' } });
  await releaseHappyDomIfRegistered();
});

let mounted: { readonly container: HTMLDivElement; readonly root: Root } | null = null;

afterEach(() => {
  act(() => mounted?.root.unmount());
  mounted?.container.remove();
  mounted = null;
  appQueryClient.clear();
});

async function mountDetail(postId = 'post-scene-text'): Promise<HTMLDivElement> {
  sessionStore.setState({ session: ACCOUNT });
  const { Router } = createRouter({ post: { pattern: '/post/$post', screen: async () => ({ default: PostDetailScreen }) } }, () => <p>absent</p>);
  navigate(`/post/${postId}`, true);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted = { container, root };
  await act(async () => {
    root.render(
      <QueryClientProvider client={appQueryClient}>
        <Router wrap={(children) => children} skeleton={null} />
      </QueryClientProvider>,
    );
  });
  for (let attempt = 0; attempt < 60 && container.querySelector('[data-comment-send], [data-comment-composer="closed"]') === null; attempt += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }
  return container;
}

describe('le détail d’une publication épingle sa saisie de commentaire', () => {
  test('le champ vit HORS du conteneur qui défile, sous lui', async () => {
    const el = await mountDetail();
    const send = el.querySelector('[data-comment-send]');
    const scroller = el.querySelector('#contenu');
    expect(send).not.toBeNull();
    expect(scroller).not.toBeNull();
    expect(scroller?.contains(send ?? null)).toBe(false);
    expect(el.querySelector('[data-comment-thread]')).not.toBeNull();
  });

  test('sans saisie épinglée (publication absente), le défilement garde seul la marge du bas de l’appareil', async () => {
    const el = await mountDetail('post-inexistant-21765');
    expect(el.querySelector('[data-comment-composer-slot]')).toBeNull();
    expect(el.querySelector('#contenu')?.classList.contains('pb-safe')).toBe(true);
  });

  test('avec la saisie épinglée, la marge du bas passe à l’emplacement, jamais aux deux', async () => {
    const el = await mountDetail();
    expect(el.querySelector('[data-comment-composer-slot]')?.classList.contains('pb-safe')).toBe(true);
    expect(el.querySelector('#contenu')?.classList.contains('pb-safe')).toBe(false);
  });

  test('la pastille d’issue d’un geste se pose au-dessus de la saisie épinglée, jamais sur elle', async () => {
    const el = await mountDetail();
    const announce = el.querySelector<HTMLElement>('[data-feed-announce]');
    const slot = el.querySelector('[data-comment-composer-slot]');
    const frame = announce?.parentElement ?? null;
    expect(slot).not.toBeNull();
    expect(frame?.classList.contains('relative')).toBe(true);
    expect(frame?.contains(el.querySelector('#contenu'))).toBe(true);
    expect(frame?.contains(slot)).toBe(false);
  });

  test('le ⋯ de la publication vit dans l’en-tête du détail, une seule fois, hors de ce qui défile', async () => {
    const el = await mountDetail();
    const menus = el.querySelectorAll('[data-feed-post-menu]');
    expect(menus.length).toBe(1);
    expect(menus[0]?.closest('header')).not.toBeNull();
    expect(el.querySelector('#contenu [data-feed-post-menu]')).toBeNull();
  });
});

describe('« Imager » n’est offert qu’une fois sur le détail d’une publication (#21864)', () => {
  test('la baguette est dans la rangée de la carte, le ⋯ de l’en-tête ne la répète pas', async () => {
    await Promise.all([import('@/components/publication-menu-panel'), import('@/lib/export/publication-image'), loadSceneExportCatalog('fr')]);
    const el = await mountDetail();
    expect(el.querySelectorAll('#contenu [data-feed-gesture="imager"]').length).toBe(1);
    await act(async () => {
      el.querySelector<HTMLButtonElement>('header [data-feed-post-menu]')?.click();
    });
    for (let attempt = 0; attempt < 30 && document.querySelector('[data-feed-post-action="report"]') === null; attempt += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }
    const ids = [...document.querySelectorAll<HTMLButtonElement>('[data-feed-post-action]')].map((entry) => entry.dataset.feedPostAction);
    expect(ids).toContain('report');
    expect(ids).not.toContain('imager');
  });
});

describe('l’issue d’un geste sur un commentaire du détail', () => {
  test('se pose dans le cadre fixe, au-dessus de la saisie épinglée, hors du défilement', async () => {
    const el = await mountDetail();
    const announce = el.querySelector<HTMLElement>('[data-comments-announce]');
    const frame = announce?.parentElement ?? null;
    expect(announce).not.toBeNull();
    expect(frame?.classList.contains('relative')).toBe(true);
    expect(el.querySelector('#contenu')?.contains(announce ?? null)).toBe(false);
    expect(el.querySelector('[data-comment-composer-slot]')?.contains(announce ?? null)).toBe(false);
  });
});

import { act } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { appQueryClient } from '@/lib/api/query-client';
import { STORY_TRAY_QUERY_KEY, type StoryTrayPost } from '@/lib/api/stories';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import type { StoryTrayGroup } from '@/lib/view/story-tray';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { StoriesView, StoryRow } from './stories';
import { StoriesCreateAction, StoriesLoadError } from './stories-parts';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/stories' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mounter = createActMounter();

afterEach(() => {
  mounter.unmountAll();
  appQueryClient.clear();
});

const tray: readonly StoryTrayPost[] = [
  { id: 'st-ines', type: 'STORY', createdAt: new Date().toISOString(), author: { id: 'u-ines', username: 'ines', displayName: 'Inès' } },
];

async function mountScreen(): Promise<HTMLElement> {
  const host = await mounter.mount(
    <QueryClientProvider client={appQueryClient}>
      <StoriesView filtreAuteur={undefined} />
    </QueryClientProvider>,
  );
  await mounter.settle();
  return host;
}

const myGroup = (): StoryTrayGroup => ({
  authorId: 'u-moi',
  author: { id: 'u-moi', displayName: 'Moi' },
  stories: [{ id: 's-moi', type: 'image', createdAt: new Date().toISOString() }],
  latestAt: Date.now(),
  hasUnseen: false,
  isMine: true,
  entryStoryId: 's-moi',
});

describe('Toutes les stories — cache-first et portes', () => {
  test('un rafraîchissement en échec garde les lignes en cache, jamais « Erreur + Réessayer » à leur place', async () => {
    appQueryClient.setQueryData(STORY_TRAY_QUERY_KEY, tray);
    const host = await mountScreen();
    await act(async () => {
      await appQueryClient
        .fetchQuery({ queryKey: STORY_TRAY_QUERY_KEY, queryFn: () => Promise.reject(new Error('réseau')), retry: false, staleTime: 0 })
        .catch(() => undefined);
    });
    await mounter.settle();
    expect(host.querySelectorAll('ul li').length).toBe(1);
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  test('l’en-tête porte le (+) « Créer une story » même quand la liste n’est pas vide', async () => {
    appQueryClient.setQueryData(STORY_TRAY_QUERY_KEY, tray);
    const host = await mountScreen();
    const create = host.querySelector('header [data-stories-create]');
    expect(create?.getAttribute('href')).toBe('/stories/new');
    expect(create?.getAttribute('aria-label')).toBe('Créer une story');
  });

  test('ma propre ligne ouvre « Mes stories », comme la tuile du rail', () => {
    const html = renderToStaticMarkup(<StoryRow language="fr" group={myGroup()} />);
    expect(html).toContain('href="/stories/mine"');
    expect(html).not.toContain('aria-label=');
    expect(html).not.toContain('href="/story/s-moi');
  });
});

describe('StoriesLoadError — « Réessayer » montre son attente', () => {
  test('pendant le nouvel essai, le bouton est occupé et ne relance rien', async () => {
    const calls: string[] = [];
    const host = await mounter.mount(<StoriesLoadError language="fr" onRetry={() => calls.push('retry')} retrying />);
    const button = host.querySelector<HTMLButtonElement>('button');
    expect(button?.getAttribute('aria-busy')).toBe('true');
    await mounter.click(button);
    expect(calls).toEqual([]);
  });

  test('au repos, le bouton relance', async () => {
    const calls: string[] = [];
    const host = await mounter.mount(<StoriesLoadError language="fr" onRetry={() => calls.push('retry')} retrying={false} />);
    const button = host.querySelector<HTMLButtonElement>('button');
    expect(button?.getAttribute('aria-busy')).toBeNull();
    await mounter.click(button);
    expect(calls).toEqual(['retry']);
  });
});

describe('Toutes les stories — les lignes et le (+) répondent à l’appui', () => {
  test('une ligne s’enfonce en s’estompant, le (+) s’enfonce', () => {
    const host = document.createElement('div');
    host.innerHTML = renderToStaticMarkup(
      <>
        <StoryRow language="fr" group={myGroup()} />
        <StoriesCreateAction language="fr" />
      </>,
    );
    expect(host.querySelector('a[href="/stories/mine"]')?.className.split(' ')).toContain('btn-press-fade');
    expect(host.querySelector('[data-stories-create]')?.className.split(' ')).toContain('btn-press');
  });
});

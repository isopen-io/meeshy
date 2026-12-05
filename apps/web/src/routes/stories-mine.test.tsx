import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';

import { MyStoriesEmpty, MyStoryCard, withServedCounts, type MyStory } from './stories-mine';

/**
 * **« MES STORIES » PARLE LA LANGUE D'INTERFACE, ET RESPECTE LA LOI 4**
 * (#6149) — patron `stories-i18n.test.tsx` : chaque pièce pure de
 * `routes/stories-mine.tsx` est rendue sans DOM ni TanStack Query
 * (`renderToStaticMarkup`), en français puis en anglais.
 */

const NOW = new Date('2026-09-24T12:00:00.000Z');

const story = (over: Partial<MyStory> & { readonly id: string }): MyStory => ({
  type: 'STORY',
  createdAt: '2026-09-22T12:00:00.000Z',
  author: { id: 'u-moi', username: 'moi' },
  ...over,
});

const noop = () => undefined;

describe('MyStoryCard — la carte rend ce qu’iOS rend', () => {
  test('la vignette est un lien VERS la story, nommé « Ouvrir » et daté', () => {
    const html = renderToStaticMarkup(
      <ul>
        <MyStoryCard story={story({ id: 's1' })} language="fr" now={NOW} onOpenViews={noop} onRequestDelete={noop} deleteDisabled={false} />
      </ul>,
    );
    expect(html).toContain('href="/story/s1?scope=mine"');
    expect(html).toContain('aria-label="Ouvrir, il y a 2 jours"');
  });

  test('la vignette est la SEULE porte vers la story, et elle porte `?scope=mine` — jamais un bouton « Ouvrir » qui la répète', () => {
    const html = renderToStaticMarkup(
      <ul>
        <MyStoryCard story={story({ id: 's1' })} language="fr" now={NOW} onOpenViews={noop} onRequestDelete={noop} deleteDisabled={false} />
      </ul>,
    );
    expect(html.match(/href="\/story\/s1\?scope=mine"/g)).toHaveLength(1);
    expect(html).not.toContain('aria-label="Ouvrir"');
  });

  test('au repos, la carte ne montre ni « Modifier » ni la poubelle : ils vivent derrière le « … » posé sur la vignette', () => {
    const html = renderToStaticMarkup(
      <ul>
        <MyStoryCard story={story({ id: 's1' })} language="fr" now={NOW} onOpenViews={noop} onRequestDelete={noop} deleteDisabled={false} />
      </ul>,
    );
    expect(html).not.toContain('aria-label="Modifier"');
    expect(html).not.toContain('aria-label="Supprimer"');
    expect(html).toMatch(/data-my-story-menu[\s\S]*?aria-haspopup="menu"/);
  });

  test('« Vues » porte le compte quand il est positif', () => {
    const html = renderToStaticMarkup(
      <ul>
        <MyStoryCard story={story({ id: 's1', viewCount: 8 })} language="fr" now={NOW} onOpenViews={noop} onRequestDelete={noop} deleteDisabled={false} />
      </ul>,
    );
    expect(html).toContain('aria-label="8 vues"');
    expect(html).toMatch(/data-my-story-views[^>]*>[\s\S]*?>8</);
  });

  test('« Vues » ne montre JAMAIS un 0 décoratif', () => {
    const html = renderToStaticMarkup(
      <ul>
        <MyStoryCard story={story({ id: 's1', viewCount: 0 })} language="fr" now={NOW} onOpenViews={noop} onRequestDelete={noop} deleteDisabled={false} />
      </ul>,
    );
    expect(html).toContain('aria-label="Vues"');
    expect(html).not.toContain('>0<');
  });

  test('rendu en anglais, la vignette et les actions parlent anglais', async () => {
    await loadInterfaceCatalog('en');
    const html = renderToStaticMarkup(
      <ul>
        <MyStoryCard story={story({ id: 's1', viewCount: 3 })} language="en" now={NOW} onOpenViews={noop} onRequestDelete={noop} deleteDisabled={false} />
      </ul>,
    );
    expect(html).toContain('aria-label="Open, 2 days ago"');
    expect(html).toContain('aria-label="More options"');
    expect(html).toContain('aria-label="3 views"');
  });
});

describe('MyStoryCard — la bande porte vues, réactions et commentaires, comme iOS', () => {
  const card = (over: Partial<MyStory>) =>
    renderToStaticMarkup(
      <ul>
        <MyStoryCard story={story({ id: 's1', ...over })} language="fr" now={NOW} onOpenViews={noop} onOpenComments={noop} onSend={noop} onRequestDelete={noop} deleteDisabled={false} />
      </ul>,
    );

  test('le cœur et la bulle se nomment comme au rail du lecteur et portent leur compte quand il est positif', () => {
    const html = card({ reactionCount: 4, commentCount: 1 });
    expect(html).toMatch(/data-my-story-reactions[^>]*aria-label="Réactions"|aria-label="Réactions"[^>]*data-my-story-reactions/);
    expect(html).toMatch(/data-my-story-comments[^>]*aria-label="Commentaires"|aria-label="Commentaires"[^>]*data-my-story-comments/);
    expect(html).toMatch(/data-my-story-comments[^>]*>[\s\S]*?>1</);
    expect(html).toMatch(/data-my-story-reactions[^>]*>[\s\S]*?>4</);
  });

  test('les comptes viennent du corpus du lecteur, le plateau ne les servant pas', () => {
    const [served, absent] = withServedCounts([story({ id: 's1' }), story({ id: 's2' })], [
      { id: 's1', type: 'STORY', createdAt: '2026-09-22T12:00:00.000Z', reactionCount: 3, commentCount: 2 },
    ]);
    expect(served?.reactionCount).toBe(3);
    expect(served?.commentCount).toBe(2);
    expect(absent?.reactionCount).toBeUndefined();
  });

  test('un compte nul ou non servi ne se dessine pas, le bouton reste nommé', () => {
    const html = card({ reactionCount: 0 });
    expect(html).toContain('aria-label="Réactions"');
    expect(html).toContain('aria-label="Commentaires"');
    expect(html).not.toContain('>0<');
  });
});

describe('MyStoriesEmpty — l’état vide, mot pour mot iOS', () => {
  test('en français', () => {
    const html = renderToStaticMarkup(<MyStoriesEmpty language="fr" />);
    expect(html).toContain('Aucune story envoyée');
    expect(html).not.toContain('apparaîtront ici');
    expect(html).toContain('href="/stories/new"');
  });

  test('en anglais — aucun français ne survit', async () => {
    await loadInterfaceCatalog('en');
    const html = renderToStaticMarkup(<MyStoriesEmpty language="en" />);
    expect(html).toContain('No stories sent');
    expect(html).not.toContain('Aucune story');
  });
});

import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import type { StoryTrayPost } from '@/lib/api/stories';

import { MyStoriesEmpty, MyStoryCard } from './stories-mine';

/**
 * **« MES STORIES » PARLE LA LANGUE D'INTERFACE, ET RESPECTE LA LOI 4**
 * (#6149) — patron `stories-i18n.test.tsx` : chaque pièce pure de
 * `routes/stories-mine.tsx` est rendue sans DOM ni TanStack Query
 * (`renderToStaticMarkup`), en français puis en anglais.
 */

const NOW = new Date('2026-09-24T12:00:00.000Z');

const story = (over: Partial<StoryTrayPost> & { readonly id: string }): StoryTrayPost => ({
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
  const card = (over: Partial<StoryTrayPost>, counts: { readonly reactionCount?: number; readonly commentCount?: number } = {}) =>
    renderToStaticMarkup(
      <ul>
        <MyStoryCard story={story({ id: 's1', ...over })} {...counts} language="fr" now={NOW} onOpenViews={noop} onOpenComments={noop} onSend={noop} onRequestDelete={noop} deleteDisabled={false} />
      </ul>,
    );
  const buttonOf = (html: string, probe: string): string => /<button[^>]*>[\s\S]*?<\/button>/g[Symbol.match](html)?.find((b) => b.includes(probe)) ?? '';
  const counter = (html: string, probe: string): string => /<span[^>]*>(\d+)<\/span>/.exec(buttonOf(html, probe))?.[1] ?? '';
  const nameOf = (html: string, probe: string): string | null => /aria-label="([^"]*)"/.exec(buttonOf(html, probe))?.[1] ?? null;

  test('le cœur et la bulle se nomment comme au rail du lecteur, et rien ne se compte sans compte servi', () => {
    const html = card({});
    expect(nameOf(html, 'data-my-story-reactions')).toBe('Réactions');
    expect(nameOf(html, 'data-my-story-comments')).toBe('Commentaires');
    expect(counter(html, 'data-my-story-reactions')).toBe('');
    expect(counter(html, 'data-my-story-comments')).toBe('');
  });

  test('comme iOS, un compte servi au-dessus de 0 s’affiche en chiffre seul, et le nom porte le mot (#21852)', () => {
    const html = card({}, { reactionCount: 4, commentCount: 2 });
    expect(counter(html, 'data-my-story-reactions')).toBe('4');
    expect(counter(html, 'data-my-story-comments')).toBe('2');
    expect(nameOf(html, 'data-my-story-reactions')).toBe('Réactions, 4');
    expect(nameOf(html, 'data-my-story-comments')).toBe('Commentaires, 2');
  });

  test('un compte à 0 ne dessine aucun chiffre (#21852)', () => {
    const html = card({}, { reactionCount: 0, commentCount: 0 });
    expect(counter(html, 'data-my-story-reactions')).toBe('');
    expect(counter(html, 'data-my-story-comments')).toBe('');
    expect(nameOf(html, 'data-my-story-reactions')).toBe('Réactions');
  });
});

describe('MyStoriesEmpty — l’état vide, mot pour mot iOS', () => {
  test('en français', () => {
    const html = renderToStaticMarkup(<MyStoriesEmpty language="fr" />);
    expect(html).toContain('Aucune story envoyée');
    expect(html).not.toContain('apparaîtront ici');
    expect(html).not.toContain('href="/stories/new"');
  });

  test('en anglais — aucun français ne survit', async () => {
    await loadInterfaceCatalog('en');
    const html = renderToStaticMarkup(<MyStoriesEmpty language="en" />);
    expect(html).toContain('No stories sent');
    expect(html).not.toContain('Aucune story');
  });
});

describe('MyStoryCard — la vignette et la bande répondent à l’appui', () => {
  test('la vignette s’enfonce, l’œil et les compteurs de la bande s’enfoncent en s’estompant', () => {
    const html = renderToStaticMarkup(
      <ul>
        <MyStoryCard story={story({ id: 's1', viewCount: 2 })} language="fr" now={NOW} onOpenViews={noop} onOpenComments={noop} onRequestDelete={noop} deleteDisabled={false} />
      </ul>,
    );
    const classes = (probe: string) => (new RegExp(`<[^>]*${probe}[^>]*>`).exec(html)?.[0].match(/class="([^"]*)"/)?.[1] ?? '').split(' ');
    expect(classes('data-my-story-open')).toContain('btn-press');
    for (const probe of ['data-my-story-views', 'data-my-story-reactions', 'data-my-story-comments']) {
      expect(classes(probe)).toContain('btn-press-fade');
    }
  });
});

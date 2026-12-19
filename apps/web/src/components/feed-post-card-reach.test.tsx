import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import type { FeedPost } from '@/lib/api/feed-pages';
import { resolveFeedCardModel } from '@/lib/feed/card-model';

import { FeedPostCard } from './feed-post-card';
import type { PostMenuHost } from './feed-post-menu';

const NOW = new Date('2026-09-13T12:00:00.000Z');

const post: FeedPost = {
  id: 'p1',
  type: 'POST',
  createdAt: '2026-09-13T11:55:00.000Z',
  content: 'Bonjour',
  originalLanguage: 'fr',
  author: { id: 'u-auteur', displayName: 'Léa', username: 'lea' },
  viewCount: 42,
  impressionCount: 128,
};

const menuFor = (viewerId: string, viewerIsAdministrator = false): PostMenuHost => ({
  viewerId,
  viewerIsAdministrator,
  onCopyText: () => undefined,
  onPin: () => undefined,
  onEdit: () => Promise.resolve('done'),
  onDelete: () => undefined,
  onReport: () => undefined,
});

const render = (menu: PostMenuHost) =>
  renderToStaticMarkup(<FeedPostCard model={resolveFeedCardModel(post, { preferredLanguages: ['fr'], now: NOW })} menu={menu} />);

describe('l’auteur lit la portée de sa publication sur la ligne de méta, comme iOS', () => {
  test('l’auteur voit ses impressions et ses vues, nommées', () => {
    const html = render(menuFor('u-auteur'));
    const reach = html.match(/<[^>]*data-feed-post-reach[^>]*>[\s\S]*?<\/(span|button)>/)?.[0] ?? '';
    expect(html).toContain('data-feed-post-reach');
    expect(html).toContain('128');
    expect(html).toContain('42');
    expect(html).toContain('aria-label="Impressions"');
    expect(html).toContain('aria-label="Vues"');
    expect(reach.startsWith('<span')).toBe(true);
  });

  test('un autre lecteur ne voit rien de ces chiffres', () => {
    const html = render(menuFor('u-autre'));
    expect(html).not.toContain('data-feed-post-reach');
  });

  test('l’administrateur auteur ouvre la liste des vues depuis ces chiffres', () => {
    const html = render(menuFor('u-auteur', true));
    expect(html).toMatch(/<button[^>]*data-feed-post-reach/);
  });
});

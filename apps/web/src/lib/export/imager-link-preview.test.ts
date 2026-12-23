import { describe, expect, test } from 'bun:test';

import type { FeedPost } from '@/lib/api/feed-pages';

import { linkPreviewOf, type LinkPreviewDeps } from './imager-link-preview';
import type { CardSource } from './message-card-paint';

const POST = '64b000000000000000000001';
const URL_OF_POST = `https://meeshy.me/post/${POST}`;

const postWith = (overrides: Partial<FeedPost>): FeedPost => ({ id: POST, type: 'POST', visibility: 'PUBLIC', ...overrides }) as FeedPost;

const depsOf = (overrides: Partial<LinkPreviewDeps> = {}) => {
  const read: string[] = [];
  const freed: string[] = [];
  const deps: LinkPreviewDeps = {
    postIdOfToken: async (token) => (token === 'abc123' ? POST : null),
    post: async (postId) => {
      read.push(postId);
      return postWith({});
    },
    faceOf: () => ({ title: 'Awa', description: 'Le port au matin', imageUrl: '/port.jpg' }),
    pixels: async (url) => ({ source: { width: 1200, height: 630 } as CardSource, dispose: () => freed.push(url) }),
    ...overrides,
  };
  return { deps, read, freed };
};

describe('linkPreviewOf — ce qu’un lien montre sur la carte', () => {
  test('une publication publique donne son auteur, son texte et son image, rendue à la fermeture', async () => {
    const { deps, freed } = depsOf();
    const preview = await linkPreviewOf(URL_OF_POST, deps);
    expect([preview?.title, preview?.description, preview?.image?.width]).toEqual(['Awa', 'Le port au matin', 1200]);
    preview?.dispose();
    expect(freed).toEqual(['/port.jpg']);
  });

  test('un lien suivi se résout avant de se lire', async () => {
    const { deps, read } = depsOf();
    expect((await linkPreviewOf('https://meeshy.me/l/abc123', deps))?.title).toBe('Awa');
    expect(read).toEqual([POST]);
  });

  test('une publication qui n’est pas publique ne donne RIEN : la carte quitte Meeshy', async () => {
    for (const visibility of ['FRIENDS', 'PRIVATE', null] as const) {
      const { deps } = depsOf({ post: async () => postWith({ visibility } as Partial<FeedPost>) });
      expect(await linkPreviewOf(URL_OF_POST, deps)).toBeNull();
    }
  });

  test('une republication publique d’un original réservé ne donne rien non plus', async () => {
    const { deps } = depsOf({ post: async () => postWith({ repostOf: { id: 'o', visibility: 'FRIENDS' } } as unknown as Partial<FeedPost>) });
    expect(await linkPreviewOf(URL_OF_POST, deps)).toBeNull();
  });

  test('un site externe ne lit rien', async () => {
    const { deps, read } = depsOf();
    expect(await linkPreviewOf('https://example.org/article', deps)).toBeNull();
    expect(read).toEqual([]);
  });

  test('sans image lisible, le titre et le texte restent', async () => {
    const { deps } = depsOf({ pixels: async () => null });
    const preview = await linkPreviewOf(URL_OF_POST, deps);
    expect([preview?.title, preview?.image]).toEqual(['Awa', null]);
  });
});

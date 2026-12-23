import { describe, expect, test } from 'bun:test';

import type { FeedPost } from '@/lib/api/feed-pages';

import { contentCardModelOf } from '@/lib/feed/content-card';

import { externalPreviewOf, linkContentOf, linkPreviewOf, type LinkPreviewDeps } from './imager-link-preview';
import type { CardSource } from './message-card-paint';

const POST = '64b000000000000000000001';
const URL_OF_POST = `https://meeshy.me/post/${POST}`;

const postWith = (overrides: Partial<FeedPost>): FeedPost => ({ id: POST, type: 'POST', visibility: 'PUBLIC', ...overrides }) as FeedPost;

const CONTENT = { kind: 'post', label: 'Post', author: 'Awa', initials: 'A', text: 'Le port au matin', ratio: 1.5, video: null, sound: null, likes: 3, favorites: 1 } as const;

const depsOf = (overrides: Partial<LinkPreviewDeps> = {}) => {
  const read: string[] = [];
  const freed: string[] = [];
  const deps: LinkPreviewDeps = {
    postIdOfToken: async (token) => (token === 'abc123' ? POST : null),
    post: async (postId) => {
      read.push(postId);
      return postWith({});
    },
    faceOf: () => ({ content: CONTENT, imageUrl: '/port.jpg', avatarUrl: '/awa.jpg' }),
    pixels: async (url) => ({ source: { width: 1200, height: 630 } as CardSource, dispose: () => freed.push(url) }),
    ...overrides,
  };
  return { deps, read, freed };
};

describe('linkPreviewOf — ce qu’un lien montre sur la carte', () => {
  test('une publication publique donne son auteur, son texte et son image, rendue à la fermeture', async () => {
    const { deps, freed } = depsOf();
    const preview = await linkPreviewOf(URL_OF_POST, deps);
    expect([preview?.title, preview?.description, preview?.image?.width, preview?.avatar?.width]).toEqual(['Awa', 'Le port au matin', 1200, 1200]);
    expect(preview?.content).toEqual(CONTENT);
    preview?.dispose();
    expect(freed).toEqual(['/port.jpg', '/awa.jpg']);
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

describe('externalPreviewOf — un site externe, lu par la passerelle', () => {
  const freed: string[] = [];
  const pixelsOf = async (blob: Blob) => ({ source: { width: blob.size, height: 1 } as CardSource, dispose: () => freed.push(blob.type) });

  test('son titre, son résumé et son image, dont les pixels se rendent à la fermeture', async () => {
    const asked: string[] = [];
    const preview = await externalPreviewOf('https://example.org/article', {
      read: async (url) => {
        asked.push(url);
        return { title: 'Un article', description: 'Son résumé', image: { data: btoa('jpeg') } };
      },
      pixelsOf,
    });
    expect(asked).toEqual(['https://example.org/article']);
    expect([preview?.title, preview?.description, preview?.image?.width, preview?.content, preview?.avatar]).toEqual(['Un article', 'Son résumé', 4, null, null]);
    preview?.dispose();
    expect(freed).toEqual(['image/jpeg']);
  });

  test('une image abîmée laisse le titre ; rien de lisible ne donne aucun aperçu', async () => {
    const broken = await externalPreviewOf('https://example.org', { read: async () => ({ title: 'Un article', description: null, image: { data: '%%%' } }), pixelsOf });
    expect([broken?.title, broken?.image]).toEqual(['Un article', null]);
    expect(await externalPreviewOf('https://example.org', { read: async () => ({ title: null, description: null, image: null }), pixelsOf })).toBeNull();
    expect(await externalPreviewOf('https://example.org', { read: async () => null, pixelsOf })).toBeNull();
  });
});

describe('linkContentOf — la carte d’un contenu Meeshy', () => {
  const modelOf = (type: string) =>
    contentCardModelOf({ id: POST, type, visibility: 'PUBLIC', content: 'Le port au matin', author: { id: 'u', username: 'awa', displayName: 'Awa' }, likeCount: 3, bookmarkCount: 1, media: [], createdAt: '2026-12-20T10:00:00Z' } as unknown as FeedPost, {
      preferredLanguages: ['fr'],
      now: new Date('2026-12-21T10:00:00Z'),
      linkType: null,
      language: 'fr',
    });

  test('le type, l’auteur et le texte ; un réel et une story se tiennent en portrait', () => {
    expect(linkContentOf(modelOf('POST'), 'Post')).toMatchObject({ kind: 'post', label: 'Post', author: 'Awa', text: 'Le port au matin', video: null, sound: null });
    expect(linkContentOf(modelOf('REEL'), 'Réel').ratio).toBeCloseTo(2 / 3, 5);
    expect(linkContentOf(modelOf('STORY'), 'Story').ratio).toBeCloseTo(2 / 3, 5);
  });
});

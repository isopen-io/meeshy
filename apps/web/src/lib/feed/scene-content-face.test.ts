import { describe, expect, test } from 'bun:test';

import type { ContentPostState } from '@/lib/api/content-card';
import type { FeedPost } from '@/lib/api/feed-pages';
import { attachmentSrc } from '@/lib/api/media-url';

import { sceneContentFaceOf } from './scene-content-face';

/** Ce que la carte d'une publication posée sur une scène montre à SON lecteur (#26806). */
const POST_ID = '66f0c0ffee0000000000c0de';
const NOW = new Date('2026-12-29T10:00:00.000Z');

const reel = (overrides: Partial<FeedPost> = {}): FeedPost => ({
  id: POST_ID,
  type: 'REEL',
  createdAt: '2026-12-29T07:00:00.000Z',
  content: 'Bonjour à tous',
  originalLanguage: 'fr',
  translations: { en: { text: 'Good morning everyone' } },
  author: { id: 'u-amani', username: 'amani', displayName: 'Amani Diallo', avatar: null },
  media: [{ id: 'v1', mimeType: 'video/mp4', fileUrl: 'posts/v1.mp4', thumbnailUrl: 'posts/v1.jpg', width: 1080, height: 1920 }],
  viewCount: 1234,
  likeCount: 12,
  commentCount: 3,
  ...overrides,
});

const face = (state: ContentPostState, preferredLanguages: readonly string[] = ['en']) =>
  sceneContentFaceOf({ target: { postId: POST_ID, type: 'REEL' }, state, now: NOW, preferredLanguages, language: 'fr' });

const card = (post: FeedPost): ContentPostState => ({ kind: 'card', post });

describe('sceneContentFaceOf', () => {
  test('la publication lisible : couverture, auteur, description servie par le Prisme, trois compteurs', () => {
    expect(face(card(reel()))).toEqual({
      state: 'ready',
      kind: 'REEL',
      author: 'Amani Diallo',
      text: 'Good morning everyone',
      textLanguage: 'en',
      cover: { src: attachmentSrc('posts/v1.jpg') },
      counts: { views: 1234, likes: 12, comments: 3 },
    });
  });

  test('sans traduction dans la langue du lecteur, la description reste l’original', () => {
    expect(face(card(reel()), ['de'])).toMatchObject({ text: 'Bonjour à tous', textLanguage: 'fr' });
  });

  test('une humeur dit son emoji avec son texte ; une publication sans texte n’a pas de description', () => {
    expect(face(card(reel({ type: 'STATUS', moodEmoji: '🌊', media: [] })))).toMatchObject({ kind: 'STATUS', text: '🌊 Good morning everyone' });
    expect('text' in face(card(reel({ content: null, translations: null })))).toBe(false);
  });

  test('un refus, ou une story éteinte, ne montre RIEN de la publication', () => {
    const nothing = { state: 'unavailable', kind: 'REEL' } as const;
    expect(face({ kind: 'unavailable' })).toEqual(nothing);
    expect(face(card(reel({ expiresAt: '2026-12-29T09:59:59.000Z' })))).toEqual(nothing);
    expect(face(card(reel({ expiresAt: '2026-12-29T10:00:01.000Z' }))).state).toBe('ready');
  });

  test('avant la réponse, et sur une panne sans rien de connu, la carte ne dit que la sorte', () => {
    expect(face({ kind: 'loading' })).toEqual({ state: 'loading', kind: 'REEL' });
    expect(face({ kind: 'failed' })).toEqual({ state: 'loading', kind: 'REEL' });
  });

  test('des compteurs absents se lisent zéro', () => {
    expect(face(card(reel({ viewCount: null, likeCount: null, commentCount: null })))).toMatchObject({ counts: { views: 0, likes: 0, comments: 0 } });
  });
});

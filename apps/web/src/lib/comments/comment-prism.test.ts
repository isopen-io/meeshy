import { describe, expect, test } from 'bun:test';

import type { FeedMedia } from '@/lib/api/feed-pages';
import type { PostComment } from '@/lib/api/publication-comments';

import { commentPrism, commentTranslatedLanguages, servedCommentAudio } from './comment-prism';

/**
 * **LE PRISME D'UN COMMENTAIRE, COMME CELUI D'UN MESSAGE** (#16541, #26315) —
 * un vocal sans texte sert sa transcription, et sa piste suit la langue de
 * cette transcription.
 *
 * Le corpus se lit sur un rang ≠ 1 (leçon 261) : le lecteur préfère
 * `['fr','en']`, et seul l'anglais existe.
 */
const READER = ['fr', 'en'];

const text = (patch: Partial<PostComment> = {}): Pick<PostComment, 'content' | 'originalLanguage' | 'translations' | 'media'> => ({
  content: 'Buenos días',
  originalLanguage: 'es',
  translations: { en: { text: 'Good morning' } },
  ...patch,
});

const voice: FeedMedia = {
  id: 'pm-voice',
  mimeType: 'audio/mp4',
  fileUrl: '/voice-es.m4a',
  transcription: { text: 'Hola a todos', language: 'es' } as FeedMedia['transcription'],
  translations: { en: { type: 'audio', transcription: 'Hello everyone', url: '/voice-en.m4a' } } as unknown as FeedMedia['translations'],
};

describe('commentPrism — un commentaire de texte', () => {
  test('sert le rang 2 à qui a choisi la traduction automatique', () => {
    const prism = commentPrism({ comment: text(), displayLanguages: READER, chosen: undefined });
    expect(prism.text.text).toBe('Good morning');
    expect(prism.servedLanguage).toBe('en');
  });

  test('l’original choisi se lit, malgré le réglage automatique', () => {
    const prism = commentPrism({ comment: text(), displayLanguages: READER, chosen: 'es' });
    expect(prism.text.text).toBe('Buenos días');
    expect(prism.servedLanguage).toBe('es');
  });

  test('sans réglage automatique, l’original se lit', () => {
    expect(commentPrism({ comment: text(), displayLanguages: [], chosen: undefined }).text.text).toBe('Buenos días');
  });

  test('la version choisie l’emporte, même sans réglage automatique', () => {
    expect(commentPrism({ comment: text(), displayLanguages: [], chosen: 'en' }).text.text).toBe('Good morning');
  });

  test('une version choisie qui n’existe pas encore laisse l’original', () => {
    expect(commentPrism({ comment: text(), displayLanguages: READER, chosen: 'de' }).text.text).toBe('Buenos días');
  });
});

describe('commentPrism — un commentaire VOCAL', () => {
  const vocal = text({ content: '', translations: {}, media: [voice] });

  test('la rangée sert la TRANSCRIPTION traduite', () => {
    expect(commentTranslatedLanguages(vocal)).toEqual(['en']);
    const prism = commentPrism({ comment: vocal, displayLanguages: READER, chosen: undefined });
    expect(prism.servedLanguage).toBe('en');
  });

  test('la piste suit la langue servie — et l’original au geste', () => {
    const served = commentPrism({ comment: vocal, displayLanguages: READER, chosen: undefined });
    expect(servedCommentAudio({ media: voice, prism: served.prism, fallbackLanguage: 'es' }).url).toBe('/voice-en.m4a');
    const original = commentPrism({ comment: vocal, displayLanguages: READER, chosen: 'es' });
    expect(servedCommentAudio({ media: voice, prism: original.prism, fallbackLanguage: 'es' }).url).toBe('/voice-es.m4a');
  });
});

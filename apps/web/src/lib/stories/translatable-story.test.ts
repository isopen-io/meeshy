import { describe, expect, test } from 'bun:test';

import { parseCanvasDocument } from '@/lib/canvas/document';

import type { StoryPlaybackStory } from './playback';
import { translatableStory } from './translatable-story';

/** CE QU'UNE STORY A DE TRADUISIBLE (#26316) — la même règle qu'au serveur et que sur les apps : tout ou rien. */
const textObject = (text: string, translations?: Record<string, string>, locale?: string) => ({
  id: text,
  kind: 'text',
  anchor: { t: 'free', x: 0.5, y: 0.5 },
  plane: 'fg',
  z: 1,
  transform: { scale: 1, rotation: 0, opacity: 1 },
  ...(locale === undefined ? {} : { locale }),
  payload: { text, ...(translations === undefined ? {} : { translations }) },
});

const sceneOf = (carrierId: string, ...objects: readonly unknown[]) => {
  const document = parseCanvasDocument({ v: 3, scenes: [{ id: 's-1', objects }] });
  if (document === null) throw new Error('scène illisible');
  return { document, carrierId };
};

const storyOf = (over: Partial<StoryPlaybackStory> = {}): StoryPlaybackStory => ({ id: 'st-1', createdAt: '2026-12-24T09:00:00.000Z', originalLanguage: 'en', ...over });

describe('translatableStory', () => {
  test('une légende seule : ses langues, demandées d’un bloc pour la story', () => {
    expect(translatableStory(storyOf({ content: 'Hello', translations: { fr: { text: 'Bonjour' } } }), null)).toEqual({
      id: 'st-1',
      kind: 'story',
      place: { kind: 'story', storyId: 'st-1' },
      originalLanguage: 'en',
      languages: ['fr'],
      parts: [{ target: { kind: 'story-text', id: 'st-1' }, originalLanguage: 'en', languages: ['fr'] }],
    });
  });

  test('une langue n’est là que lorsque TOUS les textes l’ont', () => {
    const scene = sceneOf('st-1', textObject('Hello', { fr: 'Bonjour', es: 'Hola' }), textObject('Bye', { fr: 'Salut' }));
    expect(translatableStory(storyOf(), scene)?.languages).toEqual(['fr']);
    expect(translatableStory(storyOf({ content: 'At the park' }), scene)?.languages).toEqual([]);
  });

  test('un texte déjà écrit dans la langue compte comme lu dans cette langue', () => {
    const scene = sceneOf('st-1', textObject('Hello', { fr: 'Bonjour' }), textObject('Salut', {}, 'fr'));
    expect(translatableStory(storyOf(), scene)?.languages).toEqual(['fr']);
  });

  test('la légende qui recopie la scène ne compte pas deux fois', () => {
    const scene = sceneOf('st-1', textObject('Hello', { fr: 'Bonjour' }));
    expect(translatableStory(storyOf({ content: 'Hello' }), scene)?.languages).toEqual(['fr']);
  });

  test('la scène d’une story repartagée se demande à sa source, la légende du média à son média', () => {
    const scene = sceneOf('st-source', textObject('Hola', {}, 'es'));
    const content = translatableStory(storyOf({ content: 'Look', media: [{ id: 'm-1', caption: 'A cat', captionLanguage: 'en' }] }), scene);
    expect(content?.parts.map(({ target }) => target)).toEqual([
      { kind: 'story-text', id: 'st-source' },
      { kind: 'story-text', id: 'st-1' },
      { kind: 'media-caption', id: 'm-1' },
    ]);
    expect(content?.originalLanguage).toBe('es');
    expect(content?.id).toBe('st-1');
  });

  test('une story sans aucun mot n’a rien à traduire', () => {
    expect(translatableStory(storyOf({ content: '  ' }), sceneOf('st-1', textObject('  ')))).toBeUndefined();
  });
});

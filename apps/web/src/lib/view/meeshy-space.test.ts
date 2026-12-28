import { describe, expect, test } from 'bun:test';

import type { SceneMedia } from '@/lib/api/media-library';

import { holdsCard, sceneCardOf, sceneMonthsOf, sceneSectionsOf, searchIsOffered, searchScenes, servedSpaceFilters, toggleCard, type SceneSection } from './meeshy-space';

describe('les puces de l’onglet Meeshy (#23089)', () => {
  test('l’ordre des apps, Scènes d’abord et Liens à la fin', () => {
    expect(servedSpaceFilters({ hasScenes: true, hasLinks: true })).toEqual(['scene', 'story', 'reel', 'post', 'conversation', 'media', 'audio', 'document', 'link']);
  });

  test('ce qui ne peut rien montrer n’a pas de puce', () => {
    expect(servedSpaceFilters({ hasScenes: false, hasLinks: false })).toEqual(['conversation', 'media', 'audio', 'document']);
  });
});

const day = (iso: string): number => Date.parse(`${iso}T12:00:00.000Z`);
const media = (id: string, over: Partial<SceneMedia> = {}): SceneMedia => ({ id, mimeType: 'image/jpeg', fileUrl: `/${id}`, thumbnailUrl: null, originalName: id, postedAt: day('2026-12-02'), postId: 'p1', postType: 'POST', excerpt: '', isCopy: false, ...over });

describe('mes Scènes rangées par publication (#24418)', () => {
  test('une section par publication, dans l’ordre reçu ; ses médias dans l’ordre de la publication', () => {
    const sections = sceneSectionsOf([
      media('b2', { postId: 'pb', mediaIndex: 1, mediaCount: 3, postedAt: day('2026-12-09') }),
      media('b1', { postId: 'pb', mediaIndex: 0, mediaCount: 3, postedAt: day('2026-12-09'), excerpt: 'À la plage' }),
      media('a1', { postId: 'pa', postType: 'STORY' }),
    ]);
    expect(sections.map(({ key, postType, excerpt, media: shown }) => [key, postType, excerpt, shown.map(({ id }) => id)])).toEqual([
      ['pb', 'POST', 'À la plage', ['b1', 'b2']],
      ['pa', 'STORY', '', ['a1']],
    ]);
  });

  test('un média dont la publication n’a pas d’adresse reste seul : rien ne le mêle à un autre', () => {
    expect(sceneSectionsOf([media('m1', { postId: '' }), media('m2', { postId: '' })]).map(({ media: shown }) => shown.length)).toEqual([1, 1]);
  });
});

const section = (key: string, over: Partial<SceneSection> = {}): SceneSection => ({ key, postId: key, postType: 'POST', postedAt: day('2026-12-02'), excerpt: '', media: [media(`${key}-1`, { postId: key })], ...over });

describe('les mois de la poignée (#24418)', () => {
  test('un repère par mois, à sa première publication, nommé comme sur l’iPhone', () => {
    const months = sceneMonthsOf([section('d2', { postedAt: day('2026-12-20') }), section('d1', { postedAt: day('2026-12-02') }), section('n1', { postedAt: day('2026-11-15') }), section('o1', { postedAt: day('2025-11-15') })], 'fr');
    expect(months).toEqual([
      { key: 'd2', label: 'Déc. 2026', year: '2026' },
      { key: 'n1', label: 'Nov. 2026', year: '2026' },
      { key: 'o1', label: 'Nov. 2025', year: '2025' },
    ]);
  });
});

describe('chercher dans mes publications (#24418)', () => {
  const beach = section('plage', { excerpt: 'À la Plage' });
  const deep = section('profond');
  const found = (typed: string, answered: string, sections = [beach, deep], already = [beach, deep]) => {
    const { shown, isSettled } = searchScenes({ found: sections, already, typed, answered });
    return [shown.map(({ key }) => key), isSettled];
  };

  test('le champ n’existe que si une publication porte un texte', () => {
    expect([searchIsOffered([deep]), searchIsOffered([deep, beach])]).toEqual([false, true]);
  });

  test('la réponse de la passerelle se montre telle quelle : elle cherche dans tout le texte', () => {
    expect([found('plage', 'plage'), found('  ', ''), found(' plage ', 'plage')]).toEqual([[['plage', 'profond'], true], [['plage', 'profond'], true], [['plage', 'profond'], true]]);
  });

  test('en attendant, le début des textes filtre sous le doigt, sans distinguer les majuscules', () => {
    expect([found('pla', ''), found('mer', '')]).toEqual([[['plage'], false], [[], false]]);
  });

  test('une lettre de plus ou de moins garde ce que la passerelle a trouvé', () => {
    expect([found('plag', 'PLAGE'), found('plages', 'plage'), found('mer', 'plage')]).toEqual([[['plage', 'profond'], false], [['plage', 'profond'], false], [[], false]]);
  });

  test('un champ vidé rend tout, sans filtrer sur le vide', () => {
    expect([found('', 'plage'), found('', 'plage', [beach])]).toEqual([[['plage', 'profond'], false], [['plage', 'profond'], false]]);
  });

  test('la réponse à un autre texte ne cache rien de ce qui est déjà là', () => {
    expect([found('plage', 'montagne', []), found('plage', 'mer', [deep]), found('', 'montagne', [])]).toEqual([[['plage'], false], [['plage'], false], [['plage', 'profond'], false]]);
  });

  test('une réponse vide à un texte voisin ne vaut pas pour celui-ci', () => {
    expect([found('plage', 'plagex', []), found('plage', 'plage', [])]).toEqual([[['plage'], false], [[], true]]);
  });
});

describe('la publication entière en carte (#24418)', () => {
  const id = '65f0a1b2c3d4e5f6a7b8c9d0';
  const now = day('2026-12-02') + 60_000;

  test('son adresse canonique, par genre', () => {
    expect(['POST', 'REEL', 'STORY'].map((postType) => sceneCardOf(section(id, { postType }), now))).toEqual([`https://meeshy.me/post/${id}`, `https://meeshy.me/reel/${id}`, `https://meeshy.me/story/${id}`]);
  });

  test('sans adresse, copiée de quelqu’un, ou d’une story qui n’est plus en ligne : pas de carte', () => {
    expect(sceneCardOf(section('m1', { postId: '' }), now)).toBeNull();
    expect(sceneCardOf(section(id, { media: [media('a'), media('b', { isCopy: true })] }), now)).toBeNull();
    const nextDay = day('2026-12-03');
    expect([sceneCardOf(section(id, { postType: 'STORY' }), nextDay), sceneCardOf(section(id, { postType: 'REEL' }), nextDay)]).toEqual([null, `https://meeshy.me/reel/${id}`]);
  });

  const url = `https://meeshy.me/post/${id}`;

  test('elle s’écrit à la suite du message, et un second toucher la retire', () => {
    expect([toggleCard('', url), toggleCard('regarde', url), toggleCard('regarde ', url)]).toEqual([url, `regarde ${url}`, `regarde ${url}`]);
    expect([toggleCard(url, url), toggleCard(`regarde ${url}`, url), toggleCard(`regarde ${url} vite`, url), toggleCard(`un\n${url}\ndeux`, url)]).toEqual(['', 'regarde', 'regarde vite', 'un\ndeux']);
  });

  test('une adresse plus longue n’est pas la sienne', () => {
    const longer = `${url}/comments`;
    expect([holdsCard(`voir ${url}`, url), holdsCard(longer, url), holdsCard(`(${url})`, url)]).toEqual([true, false, false]);
    expect(toggleCard(longer, url)).toBe(`${longer} ${url}`);
  });
});

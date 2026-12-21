import { describe, expect, test } from 'bun:test';

import type { FeedAuthor, FeedPost } from '@/lib/api/feed-pages';

import { MAP_SEARCH_MAX_LENGTH, mapSearchQuery, mapSearchResults, matchesPersonSearch, matchesPublicationSearch, publicationSearchCaption } from './map-search';
import type { MapPublication } from './publications';

const post = (overrides: Partial<FeedPost> & { readonly id: string }): FeedPost => ({ type: 'POST', createdAt: '2026-12-01T00:00:00.000Z', ...overrides }) as FeedPost;

const publication = (overrides: Partial<FeedPost> & { readonly id: string }, more: Partial<MapPublication> = {}): MapPublication => ({
  id: overrides.id,
  kind: 'POST',
  point: { latitude: 48.85, longitude: 2.35 },
  distanceMeters: null,
  post: post(overrides),
  geoSource: 'PLACE',
  originCity: null,
  ...more,
});

describe('ce qu’on cherche sur la carte (#24047)', () => {
  test('un champ vide ou blanc ne cherche rien', () => {
    expect(mapSearchQuery('')).toBeNull();
    expect(mapSearchQuery('   ')).toBeNull();
  });

  test('la recherche part sans ses blancs de bord, bornée à ce que la passerelle accepte', () => {
    expect(mapSearchQuery('  marché  ')).toBe('marché');
    expect(mapSearchQuery('x'.repeat(200))).toHaveLength(MAP_SEARCH_MAX_LENGTH);
  });
});

describe('une publication correspond à la recherche', () => {
  test('par son texte, sans casse ni accent', () => {
    expect(matchesPublicationSearch(publication({ id: 'a', content: 'Le Marché de Noël ouvre' }), 'marche')).toBe(true);
  });

  test('par une de ses traductions', () => {
    expect(matchesPublicationSearch(publication({ id: 'a', content: 'La reunión', translations: { en: { text: 'The meeting is moved' } } }), 'meeting')).toBe(true);
  });

  test('par le nom du lieu que l’auteur a posé', () => {
    expect(matchesPublicationSearch(publication({ id: 'a', metadata: { location: { name: 'Tour Eiffel' } } }), 'eiffel')).toBe(true);
  });

  test('par le lieu que la passerelle a hissé à la racine de la publication', () => {
    const hoisted = { ...publication({ id: 'a' }), post: { ...post({ id: 'a' }), location: { name: 'Jardin du Luxembourg' } } as unknown as FeedPost };
    expect(matchesPublicationSearch(hoisted, 'luxembourg')).toBe(true);
  });

  test('par sa ville d’origine', () => {
    expect(matchesPublicationSearch(publication({ id: 'a' }, { originCity: 'Courbevoie' }), 'courbe')).toBe(true);
  });

  test('par son auteur, nom affiché ou pseudo', () => {
    const item = publication({ id: 'a', author: { id: 'u', username: 'sofia.r', displayName: 'Sofía Reyes' } as FeedAuthor });
    expect(matchesPublicationSearch(item, 'sofia')).toBe(true);
    expect(matchesPublicationSearch(item, 'reyes')).toBe(true);
  });

  test('ce qui ne porte le mot nulle part ne correspond pas', () => {
    expect(matchesPublicationSearch(publication({ id: 'a', content: 'Bonjour' }, { originCity: 'Paris' }), 'marché')).toBe(false);
  });
});

describe('une personne correspond à la recherche', () => {
  test('par son nom ou son pseudo, sans casse ni accent', () => {
    expect(matchesPersonSearch({ name: 'Amina Diallo', handle: 'amina.d' }, 'DIAL')).toBe(true);
    expect(matchesPersonSearch({ name: 'Amina Diallo', handle: 'amina.d' }, 'amina.d')).toBe(true);
    expect(matchesPersonSearch({ name: 'Kwame', handle: undefined }, 'amina')).toBe(false);
  });
});

describe('les résultats', () => {
  const people = [
    { id: 'u1', name: 'Amina Diallo', handle: 'amina', avatar: undefined, point: { latitude: 1, longitude: 1 } },
    { id: 'u2', name: 'Kwame', handle: 'kwame', avatar: undefined, point: { latitude: 2, longitude: 2 } },
  ];
  const publications = [publication({ id: 'p1', content: 'Amina expose ses toiles' }), publication({ id: 'p2', content: 'Rien à voir' })];

  test('les personnes d’abord, puis les publications ; seulement ce qui correspond', () => {
    expect(mapSearchResults({ query: 'amina', people, publications }).map((result) => `${result.kind}:${result.id}`)).toEqual(['person:u1', 'publication:p1']);
  });

  test('une passerelle d’avant rend la liste non filtrée : rien de ce qui s’affiche n’échappe à la recherche', () => {
    expect(mapSearchResults({ query: 'toiles', people, publications }).map((result) => result.id)).toEqual(['p1']);
  });

  test('une même publication reçue deux fois ne fait qu’un résultat', () => {
    const twice = [...publications, publication({ id: 'p1', content: 'Amina expose ses toiles' })];
    expect(mapSearchResults({ query: 'amina', people: [], publications: twice }).map((result) => result.id)).toEqual(['p1']);
  });

  test('la liste reste courte', () => {
    const many = Array.from({ length: 30 }, (_, index) => publication({ id: `p${index}`, content: 'marché' }));
    expect(mapSearchResults({ query: 'marché', people: [], publications: many, limit: 6 })).toHaveLength(6);
  });
});

describe('ce qu’une ligne de publication dit', () => {
  test('ses premiers mots, sinon son lieu, sinon sa ville, sinon son auteur', () => {
    expect(publicationSearchCaption({ text: 'Bonjour à tous', publication: publication({ id: 'a', metadata: { location: { name: 'Tour Eiffel' } } }) })).toBe('Bonjour à tous');
    expect(publicationSearchCaption({ text: '', publication: publication({ id: 'a', metadata: { location: { name: 'Tour Eiffel' } } }) })).toBe('Tour Eiffel');
    expect(publicationSearchCaption({ text: '', publication: publication({ id: 'a' }, { originCity: 'Paris' }) })).toBe('Paris');
    expect(publicationSearchCaption({ text: '', publication: publication({ id: 'a', author: { id: 'u', username: 'sofia', displayName: 'Sofía' } as FeedAuthor }) })).toBe('Sofía');
    expect(publicationSearchCaption({ text: '', publication: publication({ id: 'a' }) })).toBeNull();
  });
});

import { describe, expect, test } from 'bun:test';

import { communityPublicationFields, studioCommunityFromSearch } from './publication-community';

/**
 * PUBLIER DANS UNE COMMUNAUTÉ (#21454) — le studio ouvert depuis l'onglet
 * Publications d'une communauté (`/posts/new?community=<id>`) emporte son
 * identifiant, et l'audience par défaut y est la communauté elle-même.
 */

const ID = '65f1c0ffee0000000000abcd';

describe('studioCommunityFromSearch — l’adresse ne désigne qu’un identifiant de communauté', () => {
  test('un ObjectId est lu', () => {
    expect(studioCommunityFromSearch(new URLSearchParams({ community: ID }))).toBe(ID);
  });

  test('absent, vide ou mal formé ⇒ aucune communauté (jamais une valeur libre envoyée à la passerelle)', () => {
    expect(studioCommunityFromSearch(new URLSearchParams())).toBeNull();
    expect(studioCommunityFromSearch(new URLSearchParams({ community: '' }))).toBeNull();
    expect(studioCommunityFromSearch(new URLSearchParams({ community: 'mshy_polyglottes' }))).toBeNull();
    expect(studioCommunityFromSearch(new URLSearchParams({ community: `${ID}x` }))).toBeNull();
  });
});

describe('communityPublicationFields — ce que la publication emporte de sa communauté', () => {
  test('un post sans audience choisie part dans la communauté, réservé à ses membres', () => {
    expect(communityPublicationFields({ kind: 'POST', communityId: ID, visibility: null })).toEqual({ communityId: ID, visibility: 'COMMUNITY' });
  });

  test('une audience CHOISIE par l’auteur est gardée telle quelle', () => {
    expect(communityPublicationFields({ kind: 'REEL', communityId: ID, visibility: 'PUBLIC' })).toEqual({ communityId: ID, visibility: 'PUBLIC' });
  });

  test('une story ne part jamais dans une communauté (l’onglet ne lit que posts et réels)', () => {
    expect(communityPublicationFields({ kind: 'STORY', communityId: ID, visibility: null })).toEqual({});
    expect(communityPublicationFields({ kind: 'STORY', communityId: ID, visibility: 'FRIENDS' })).toEqual({ visibility: 'FRIENDS' });
  });

  test('sans communauté, rien ne change : l’audience choisie seule, jamais un défaut inventé', () => {
    expect(communityPublicationFields({ kind: 'POST', communityId: null, visibility: null })).toEqual({});
    expect(communityPublicationFields({ kind: 'POST', communityId: null, visibility: 'FRIENDS' })).toEqual({ visibility: 'FRIENDS' });
  });
});

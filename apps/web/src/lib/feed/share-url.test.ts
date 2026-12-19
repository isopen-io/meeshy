import { describe, expect, test } from 'bun:test';

import { contentLinkTarget } from '@meeshy/shared/utils/content-link';

import { publicationShareUrl } from './share-url';

const ID = '64f1c2a9e8b7d6c5b4a39281';

describe('publicationShareUrl — l’adresse canonique d’un contenu, par nature (#22422)', () => {
  test('un post se partage sous /post/<id>', () => {
    expect(publicationShareUrl(ID, 'POST')).toBe(`https://meeshy.me/post/${ID}`);
  });

  test('un réel, une story et une humeur ont chacun leur adresse — jamais celle d’un post', () => {
    expect(publicationShareUrl(ID, 'REEL')).toBe(`https://meeshy.me/reel/${ID}`);
    expect(publicationShareUrl(ID, 'STORY')).toBe(`https://meeshy.me/story/${ID}`);
    expect(publicationShareUrl(ID, 'STATUS')).toBe(`https://meeshy.me/mood/${ID}`);
  });

  test('une nature inconnue garde /post/<id> : la passerelle lit la nature sur le contenu', () => {
    expect(publicationShareUrl(ID, null)).toBe(`https://meeshy.me/post/${ID}`);
  });

  test('l’adresse partagée est celle que la loi commune relit, avec sa nature', () => {
    (['POST', 'REEL', 'STORY', 'STATUS'] as const).forEach((type) => {
      expect(contentLinkTarget(publicationShareUrl(ID, type))).toEqual({ kind: 'content', postId: ID, type });
    });
  });

  test('l’identifiant est ENCODÉ — un id hostile ne sort jamais du chemin', () => {
    expect(publicationShareUrl('a/../b?x=1', 'REEL')).toBe('https://meeshy.me/reel/a%2F..%2Fb%3Fx%3D1');
  });
});

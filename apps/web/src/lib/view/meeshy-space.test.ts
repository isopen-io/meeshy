import { describe, expect, test } from 'bun:test';

import { servedSpaceFilters } from './meeshy-space';

describe('les puces de l’onglet Meeshy (#23089)', () => {
  test('l’ordre des apps, Scènes d’abord et Liens à la fin', () => {
    expect(servedSpaceFilters({ hasScenes: true, hasLinks: true })).toEqual(['scene', 'story', 'reel', 'post', 'conversation', 'media', 'audio', 'document', 'link']);
  });

  test('ce qui ne peut rien montrer n’a pas de puce', () => {
    expect(servedSpaceFilters({ hasScenes: false, hasLinks: false })).toEqual(['conversation', 'media', 'audio', 'document']);
  });
});

import { describe, expect, test } from 'bun:test';

import { sceneMentionOf } from './scene-mention';

describe('sceneMentionOf', () => {
  test('un « @pseudo » qui porte une identité mentionne cette personne', () => {
    expect(sceneMentionOf({ text: ' @amani.d-2 ', referenceUserId: 'u1' })).toEqual({ userId: 'u1', username: 'amani.d-2' });
  });

  test('retouchée, l’identité tient : seul le pseudo n’est plus dit par le texte', () => {
    expect(sceneMentionOf({ text: 'avec @amani', referenceUserId: 'u1' })).toEqual({ userId: 'u1', username: null });
    expect(sceneMentionOf({ referenceUserId: 'u1' })).toEqual({ userId: 'u1', username: null });
  });

  test('sans identité, un « @pseudo » n’est qu’un texte', () => {
    expect(sceneMentionOf({ text: '@amani' })).toBeNull();
    expect(sceneMentionOf({ text: '@amani', referenceUserId: '' })).toBeNull();
  });
});

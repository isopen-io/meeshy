import { describe, expect, test } from 'bun:test';

import { FEED_FOCUS_PARAM, focusedFeedOrder } from './feed-focus';

/**
 * **LE FEED POSITIONNÉ SUR UNE PUBLICATION (#21307)** — toucher la carte d'une
 * publication ouvre le Feed sur elle (`/feed?post=<id>`), jamais son détail :
 * elle passe en tête, le fil suit, sans doublon.
 */
const post = (id: string) => ({ id });

describe('focusedFeedOrder', () => {
  test('l’adresse du flux nomme la publication par `post`', () => {
    expect(FEED_FOCUS_PARAM).toBe('post');
  });

  test('la publication visée passe en tête, le fil suit sans la répéter', () => {
    expect(focusedFeedOrder([post('a'), post('b'), post('c')], post('b')).map((p) => p.id)).toEqual(['b', 'a', 'c']);
  });

  test('une publication hors du fil chargé s’y ajoute en tête', () => {
    expect(focusedFeedOrder([post('a')], post('z')).map((p) => p.id)).toEqual(['z', 'a']);
  });

  test('sans publication visée, le fil reste tel quel, même identité', () => {
    const posts = [post('a')];
    expect(focusedFeedOrder(posts, undefined)).toBe(posts);
  });
});

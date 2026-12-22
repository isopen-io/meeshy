import { describe, expect, test } from 'bun:test';

import { SEARCH_TABS, searchTabOf } from './global-search-screen';

/**
 * #14620 — la recherche générale : Messages · Posts · Personnes (plus
 * d'onglet Conversations), puis Communautés en dernier comme sur iOS (#25788),
 * l'onglet demandé par `?tab=` et Messages sinon.
 */
describe('la recherche générale', () => {
  test('les onglets sont Messages, Posts, Personnes, Communautés — Conversations n’en est plus', () => {
    expect(SEARCH_TABS).toEqual(['messages', 'posts', 'people', 'communities']);
  });

  test('?tab= choisit l’onglet, un onglet inconnu ouvre Messages', () => {
    expect(searchTabOf('posts')).toBe('posts');
    expect(searchTabOf('communities')).toBe('communities');
    expect(searchTabOf('conversations')).toBe('messages');
    expect(searchTabOf(null)).toBe('messages');
  });
});

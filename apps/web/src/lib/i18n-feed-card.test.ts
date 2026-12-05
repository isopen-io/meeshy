import { describe, expect, test } from 'bun:test';

import { catalogPlaceholders } from './i18n-catalog';
import { FEED_CARD_CATALOGS, translateFeedCard, type FeedCardKey } from './i18n-feed-card';
import { SUPPORTED_INTERFACE_LANGUAGES } from './inline-interface-language-bootstrap.js';

const sorted = (values: Iterable<string>): readonly string[] => [...values].sort();

describe('le catalogue de la carte du fil', () => {
  test('chaque langue porte les clés du français, avec ses paramètres, sans valeur vide ni recopie', () => {
    const french = FEED_CARD_CATALOGS.fr;
    for (const language of SUPPORTED_INTERFACE_LANGUAGES) {
      const catalog = FEED_CARD_CATALOGS[language];
      expect({ language, keys: sorted(Object.keys(catalog)) }).toEqual({ language, keys: sorted(Object.keys(french)) });
      for (const key of Object.keys(french) as FeedCardKey[]) {
        expect({ language, key, empty: catalog[key].trim() === '' }).toEqual({ language, key, empty: false });
        expect({ language, key, params: sorted(catalogPlaceholders(catalog[key])) }).toEqual({ language, key, params: sorted(catalogPlaceholders(french[key])) });
      }
    }
    expect(FEED_CARD_CATALOGS.en['feed.post.comments.viewAll.other']).not.toBe(french['feed.post.comments.viewAll.other']);
  });

  test('interpole le compte dans la langue demandée', () => {
    expect(translateFeedCard('fr', 'feed.post.comments.viewAll.other', { count: '12' })).toBe('Voir les 12 commentaires');
    expect(translateFeedCard('en', 'feed.post.comments.viewAll.other', { count: '12' })).toBe('View all 12 comments');
  });
});

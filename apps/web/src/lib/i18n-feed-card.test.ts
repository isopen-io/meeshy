import { describe, expect, test } from 'bun:test';

import { catalogPlaceholders } from './i18n-catalog';
import { FEED_CARD_CATALOGS, translateFeedCard, translateFeedCardCount, type FeedCardKey } from './i18n-feed-card';
import { SUPPORTED_INTERFACE_LANGUAGES } from './inline-interface-language-bootstrap.js';

const sorted = (values: Iterable<string>): readonly string[] => [...values].sort();

describe('le catalogue de la carte du fil', () => {
  test('chaque langue porte les clés du français, avec ses paramètres, sans valeur vide ni recopie', () => {
    const french = FEED_CARD_CATALOGS.fr;
    for (const language of SUPPORTED_INTERFACE_LANGUAGES) {
      const catalog = FEED_CARD_CATALOGS[language];
      const extras = Object.keys(catalog).filter((key) => !(key in french));
      const base = Object.keys(catalog).filter((key) => key in french);
      expect({ language, keys: sorted(base) }).toEqual({ language, keys: sorted(Object.keys(french)) });
      for (const extra of extras) {
        expect({ language, extra, plural: /^feed\.post\.comments\.(count|viewAll)\.(zero|two|few|many)$/.test(extra) }).toEqual({ language, extra, plural: true });
        const text = (catalog as Readonly<Record<string, string>>)[extra] ?? '';
        expect({ language, extra, empty: text.trim() === '' }).toEqual({ language, extra, empty: false });
        expect(catalogPlaceholders(text).every((name) => name === 'count')).toBe(true);
      }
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

describe('le compte des commentaires suit les catégories plurielles de la langue', () => {
  test('en arabe : deux, quelques-uns, beaucoup, cent', () => {
    expect(translateFeedCardCount('ar', 'feed.post.comments.count', 1)).toBe('تعليق واحد');
    expect(translateFeedCardCount('ar', 'feed.post.comments.count', 2)).toBe('تعليقان');
    expect(translateFeedCardCount('ar', 'feed.post.comments.count', 3)).toBe('3 تعليقات');
    expect(translateFeedCardCount('ar', 'feed.post.comments.count', 11)).toBe('11 تعليقًا');
    expect(translateFeedCardCount('ar', 'feed.post.comments.count', 100)).toBe('100 تعليق');
    expect(translateFeedCardCount('ar', 'feed.post.comments.viewAll', 2)).toBe('عرض التعليقَين');
    expect(translateFeedCardCount('ar', 'feed.post.comments.viewAll', 3)).toBe('عرض التعليقات الـ3');
    expect(translateFeedCardCount('ar', 'feed.post.comments.viewAll', 11)).toBe('عرض الـ11 تعليقًا');
    expect(translateFeedCardCount('ar', 'feed.post.comments.viewAll', 100)).toBe('عرض الـ100 تعليق');
  });

  test('les autres langues gardent un et autre', () => {
    expect(translateFeedCardCount('fr', 'feed.post.comments.count', 1)).toBe('1 commentaire');
    expect(translateFeedCardCount('fr', 'feed.post.comments.count', 2)).toBe('2 commentaires');
    expect(translateFeedCardCount('fr', 'feed.post.comments.count', 1000000)).toBe('1000000 commentaires');
    expect(translateFeedCardCount('en', 'feed.post.comments.viewAll', 12)).toBe('View all 12 comments');
  });
});

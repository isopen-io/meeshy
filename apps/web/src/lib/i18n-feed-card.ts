import ar from './interface-catalogs/catalog-feed-card-ar';
import de from './interface-catalogs/catalog-feed-card-de';
import en from './interface-catalogs/catalog-feed-card-en';
import es from './interface-catalogs/catalog-feed-card-es';
import fr from './interface-catalogs/catalog-feed-card-fr';
import it from './interface-catalogs/catalog-feed-card-it';
import pt from './interface-catalogs/catalog-feed-card-pt';
import type { InterfaceLanguage } from './interface-language';

export type FeedCardKey = keyof typeof fr;

export type FeedCardCountKey = 'feed.post.comments.count' | 'feed.post.comments.viewAll';

type FeedCardPluralExtra = `${FeedCardCountKey}.${'zero' | 'two' | 'few' | 'many'}`;

export type FeedCardCatalog = Readonly<Record<FeedCardKey, string>> & Readonly<Partial<Record<FeedCardPluralExtra, string>>>;

const CATALOGS: Readonly<Record<InterfaceLanguage, FeedCardCatalog>> = { fr, en, es, pt, de, it, ar };

export const FEED_CARD_CATALOGS = CATALOGS;

export function translateFeedCard(language: InterfaceLanguage, key: FeedCardKey, params: Readonly<Record<string, string>> = {}): string {
  return CATALOGS[language][key].replace(/\{(\w+)\}/g, (whole, name: string) => params[name] ?? whole);
}

const pluralRules = new Map<InterfaceLanguage, Intl.PluralRules>();

const pluralCategory = (language: InterfaceLanguage, count: number): Intl.LDMLPluralRule => {
  const known = pluralRules.get(language);
  if (known !== undefined) return known.select(count);
  const created = new Intl.PluralRules(language);
  pluralRules.set(language, created);
  return created.select(count);
};

export function translateFeedCardCount(language: InterfaceLanguage, key: FeedCardCountKey, count: number): string {
  const category = pluralCategory(language, count);
  const catalog = CATALOGS[language];
  const extraKey: FeedCardPluralExtra | null = category === 'one' || category === 'other' ? null : `${key}.${category}`;
  const extra = extraKey === null ? undefined : catalog[extraKey];
  const baseKey: FeedCardKey = count === 1 ? `${key}.one` : `${key}.other`;
  const template = extra ?? catalog[baseKey];
  return template.replace(/\{count\}/g, String(count));
}

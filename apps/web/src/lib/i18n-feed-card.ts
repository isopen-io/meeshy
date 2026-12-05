import ar from './interface-catalogs/catalog-feed-card-ar';
import de from './interface-catalogs/catalog-feed-card-de';
import en from './interface-catalogs/catalog-feed-card-en';
import es from './interface-catalogs/catalog-feed-card-es';
import fr from './interface-catalogs/catalog-feed-card-fr';
import it from './interface-catalogs/catalog-feed-card-it';
import pt from './interface-catalogs/catalog-feed-card-pt';
import type { InterfaceLanguage } from './interface-language';

export type FeedCardKey = keyof typeof fr;

export type FeedCardCatalog = Readonly<Record<FeedCardKey, string>>;

const CATALOGS: Readonly<Record<InterfaceLanguage, FeedCardCatalog>> = { fr, en, es, pt, de, it, ar };

export const FEED_CARD_CATALOGS = CATALOGS;

export function translateFeedCard(language: InterfaceLanguage, key: FeedCardKey, params: Readonly<Record<string, string>> = {}): string {
  return CATALOGS[language][key].replace(/\{(\w+)\}/g, (whole, name: string) => params[name] ?? whole);
}

/**
 * LE CATALOGUE DU SONDAGE (#12639) — composer un sondage, le lire dans le fil,
 * voter, ouvrir ses résultats, dans les sept langues du produit. Même
 * mécanique que la traduction sur l'appareil (`i18n-device-translation-catalog.ts`) :
 * un `import()` par langue, chargé par la bulle d'un sondage ou par la tuile
 * du composeur, jamais au démarrage — le catalogue d'interface est à son
 * plafond (`budgets.json` › `interface_catalogs`).
 *
 * Aucun repli : une clé absente d'une langue est une erreur de compilation
 * (`satisfies PollCatalog`) et un témoin rouge (`i18n-poll-catalog.test.ts`) ;
 * un catalogue lu avant d'être chargé lève.
 */
import type FrenchPoll from './interface-catalogs/catalog-poll-fr';
import type { InterfaceLanguage } from './interface-language';

type FrenchPollCatalog = typeof FrenchPoll;

export type PollCatalogKey = keyof FrenchPollCatalog;

export type PollCatalog = Readonly<Record<PollCatalogKey, string>>;

type Placeholders<S extends string> = S extends `${string}{${infer Name}}${infer Rest}` ? Name | Placeholders<Rest> : never;

type TranslatePollArgs<K extends PollCatalogKey> = [Placeholders<FrenchPollCatalog[K]>] extends [never]
  ? []
  : [params: Readonly<Record<Placeholders<FrenchPollCatalog[K]>, string>>];

type CatalogModule = { readonly default: PollCatalog };

const LOADERS: Readonly<Record<InterfaceLanguage, () => Promise<CatalogModule>>> = {
  fr: () => import('./interface-catalogs/catalog-poll-fr'),
  en: () => import('./interface-catalogs/catalog-poll-en'),
  es: () => import('./interface-catalogs/catalog-poll-es'),
  pt: () => import('./interface-catalogs/catalog-poll-pt'),
  de: () => import('./interface-catalogs/catalog-poll-de'),
  it: () => import('./interface-catalogs/catalog-poll-it'),
  ar: () => import('./interface-catalogs/catalog-poll-ar'),
};

const loaded = new Map<InterfaceLanguage, PollCatalog>();
const inFlight = new Map<InterfaceLanguage, Promise<PollCatalog>>();

export const isPollCatalogLoaded = (language: InterfaceLanguage): boolean => loaded.has(language);

export function loadPollCatalog(language: InterfaceLanguage): Promise<PollCatalog> {
  const ready = loaded.get(language);
  if (ready !== undefined) return Promise.resolve(ready);
  const pending = inFlight.get(language);
  if (pending !== undefined) return pending;

  const request = LOADERS[language]().then(
    ({ default: catalog }) => {
      loaded.set(language, catalog);
      inFlight.delete(language);
      return catalog;
    },
    (error: unknown) => {
      inFlight.delete(language);
      throw error;
    },
  );
  inFlight.set(language, request);
  return request;
}

const PLACEHOLDER = /\{(\w+)\}/g;

export function translatePoll<K extends PollCatalogKey>(language: InterfaceLanguage, key: K, ...params: TranslatePollArgs<K>): string;
export function translatePoll(language: InterfaceLanguage, key: PollCatalogKey, params?: Readonly<Record<string, string>>): string {
  const catalog = loaded.get(language);
  if (catalog === undefined) throw new Error(`Catalogue du sondage « ${language} » lu avant d'être chargé (loadPollCatalog).`);
  const text = catalog[key];
  if (params === undefined) return text;
  return text.replace(PLACEHOLDER, (whole, name: string) => params[name] ?? whole);
}

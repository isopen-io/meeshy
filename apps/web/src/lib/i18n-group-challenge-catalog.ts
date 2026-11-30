/**
 * LE CATALOGUE DU DÉFI DE GROUPE (#21069, chantier #17380) — les libellés `groupChallenge.*` de la section
 * « Défi du groupe » de la feuille de détails, dans les sept langues du produit. Même mécanique que le
 * catalogue des statistiques (`i18n-conversation-stats-catalog.ts`) : un `import()` par langue, chargé par la
 * section (`conversation-group-challenge-section.tsx`), elle-même chargée à la demande — le catalogue
 * d'interface est à son plafond, et seul le lecteur qui ouvre les détails d'un groupe en paie les octets.
 *
 * Aucun repli : une clé absente d'une langue est une erreur de compilation (`satisfies GroupChallengeCatalog`)
 * et un témoin rouge (`i18n-group-challenge-catalog.test.ts`) ; un catalogue lu avant d'être chargé lève.
 */
import type FrenchGroupChallenge from './interface-catalogs/catalog-group-challenge-fr';
import type { InterfaceLanguage } from './interface-language';

type FrenchGroupChallengeCatalog = typeof FrenchGroupChallenge;

export type GroupChallengeCatalogKey = keyof FrenchGroupChallengeCatalog;

export type GroupChallengeCatalog = Readonly<Record<GroupChallengeCatalogKey, string>>;

type Placeholders<S extends string> = S extends `${string}{${infer Name}}${infer Rest}`
  ? Name | Placeholders<Rest>
  : never;

type TranslateGroupChallengeArgs<K extends GroupChallengeCatalogKey> = [Placeholders<FrenchGroupChallengeCatalog[K]>] extends [never]
  ? []
  : [params: Readonly<Record<Placeholders<FrenchGroupChallengeCatalog[K]>, string>>];

type CatalogModule = { readonly default: GroupChallengeCatalog };

const LOADERS: Readonly<Record<InterfaceLanguage, () => Promise<CatalogModule>>> = {
  fr: () => import('./interface-catalogs/catalog-group-challenge-fr'),
  en: () => import('./interface-catalogs/catalog-group-challenge-en'),
  es: () => import('./interface-catalogs/catalog-group-challenge-es'),
  pt: () => import('./interface-catalogs/catalog-group-challenge-pt'),
  de: () => import('./interface-catalogs/catalog-group-challenge-de'),
  it: () => import('./interface-catalogs/catalog-group-challenge-it'),
  ar: () => import('./interface-catalogs/catalog-group-challenge-ar'),
};

const loaded = new Map<InterfaceLanguage, GroupChallengeCatalog>();
const inFlight = new Map<InterfaceLanguage, Promise<GroupChallengeCatalog>>();

export const isGroupChallengeCatalogLoaded = (language: InterfaceLanguage): boolean => loaded.has(language);

export function loadGroupChallengeCatalog(language: InterfaceLanguage): Promise<GroupChallengeCatalog> {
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

export function translateGroupChallenge<K extends GroupChallengeCatalogKey>(
  language: InterfaceLanguage,
  key: K,
  ...params: TranslateGroupChallengeArgs<K>
): string;
export function translateGroupChallenge(
  language: InterfaceLanguage,
  key: GroupChallengeCatalogKey,
  params?: Readonly<Record<string, string>>,
): string {
  const catalog = loaded.get(language);
  if (catalog === undefined) {
    throw new Error(`Catalogue du défi de groupe « ${language} » lu avant d'être chargé (loadGroupChallengeCatalog).`);
  }
  const text = catalog[key];
  if (params === undefined) return text;
  return text.replace(PLACEHOLDER, (whole, name: string) => params[name] ?? whole);
}

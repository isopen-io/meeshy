import type FrenchMyFriends from './interface-catalogs/catalog-my-friends-fr';
import type { InterfaceLanguage } from './interface-language';

/**
 * LE CATALOGUE DE « MES AMIS » (#21589) — les libellés `myFriends.*` de l'écran
 * « Mes amis » et de l'en-tête des tuiles « Mon réseau » de la vue Amis, dans
 * les sept langues du produit. Même mécanique que `i18n-circles-catalog.ts` :
 * un `import()` par langue, chargé avec les deux écrans (`route-table.tsx`),
 * jamais au démarrage — le catalogue d'interface est à son plafond
 * (`budgets.json` › `interface_catalogs`).
 *
 * Aucun repli : une clé absente d'une langue est une erreur de compilation
 * (`satisfies MyFriendsCatalog`) et un témoin rouge ; un catalogue lu avant
 * d'être chargé lève. Les paramètres se NOMMENT (`{query}`).
 */
type FrenchMyFriendsCatalog = typeof FrenchMyFriends;

export type MyFriendsCatalogKey = keyof FrenchMyFriendsCatalog;

export type MyFriendsCatalog = Readonly<Record<MyFriendsCatalogKey, string>>;

type Placeholders<S extends string> = S extends `${string}{${infer Name}}${infer Rest}` ? Name | Placeholders<Rest> : never;

type TranslateArgs<K extends MyFriendsCatalogKey> = [Placeholders<FrenchMyFriendsCatalog[K]>] extends [never]
  ? []
  : [params: Readonly<Record<Placeholders<FrenchMyFriendsCatalog[K]>, string>>];

type CatalogModule = { readonly default: MyFriendsCatalog };

const LOADERS: Readonly<Record<InterfaceLanguage, () => Promise<CatalogModule>>> = {
  fr: () => import('./interface-catalogs/catalog-my-friends-fr'),
  en: () => import('./interface-catalogs/catalog-my-friends-en'),
  es: () => import('./interface-catalogs/catalog-my-friends-es'),
  pt: () => import('./interface-catalogs/catalog-my-friends-pt'),
  de: () => import('./interface-catalogs/catalog-my-friends-de'),
  it: () => import('./interface-catalogs/catalog-my-friends-it'),
  ar: () => import('./interface-catalogs/catalog-my-friends-ar'),
};

const PLACEHOLDER = /\{(\w+)\}/g;

const loaded = new Map<InterfaceLanguage, MyFriendsCatalog>();
const inFlight = new Map<InterfaceLanguage, Promise<MyFriendsCatalog>>();

export const isMyFriendsCatalogLoaded = (language: InterfaceLanguage): boolean => loaded.has(language);

export function loadMyFriendsCatalog(language: InterfaceLanguage): Promise<MyFriendsCatalog> {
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

export function translateMyFriends<K extends MyFriendsCatalogKey>(language: InterfaceLanguage, key: K, ...params: TranslateArgs<K>): string;
export function translateMyFriends(language: InterfaceLanguage, key: MyFriendsCatalogKey, params?: Readonly<Record<string, string>>): string {
  const catalog = loaded.get(language);
  if (catalog === undefined) {
    throw new Error(`Catalogue « Mes amis » « ${language} » lu avant d'être chargé (loadMyFriendsCatalog).`);
  }
  const text = catalog[key];
  if (params === undefined) return text;
  return text.replace(PLACEHOLDER, (whole, name: string) => params[name] ?? whole);
}

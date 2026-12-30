/**
 * LE CATALOGUE DES CHANGEMENTS D'IDENTITÉ (#6326) — les libellés `identity.*` des feuilles « changer de pseudo »,
 * « d'adresse », « de numéro » (`routes/profile-credentials-sheets.tsx`). Un `import()` par langue, chargé AVEC ces
 * feuilles et jamais au démarrage : le catalogue d'interface est à son plafond (`budgets.json` › `interface_catalogs`).
 *
 * Aucun repli : une clé absente d'une langue est une erreur de compilation (`satisfies IdentityCatalog`) et un
 * témoin rouge (`i18n-identity-catalog.test.ts`) ; un catalogue lu avant d'être chargé lève.
 */
import type FrenchIdentity from './interface-catalogs/catalog-identity-fr';
import type { InterfaceLanguage } from './interface-language';

type FrenchIdentityCatalog = typeof FrenchIdentity;

export type IdentityCatalogKey = keyof FrenchIdentityCatalog;

export type IdentityCatalog = Readonly<Record<IdentityCatalogKey, string>>;

type Placeholders<S extends string> = S extends `${string}{${infer Name}}${infer Rest}` ? Name | Placeholders<Rest> : never;

type TranslateIdentityArgs<K extends IdentityCatalogKey> = [Placeholders<FrenchIdentityCatalog[K]>] extends [never]
  ? []
  : [params: Readonly<Record<Placeholders<FrenchIdentityCatalog[K]>, string>>];

type CatalogModule = { readonly default: IdentityCatalog };

const LOADERS: Readonly<Record<InterfaceLanguage, () => Promise<CatalogModule>>> = {
  fr: () => import('./interface-catalogs/catalog-identity-fr'),
  en: () => import('./interface-catalogs/catalog-identity-en'),
  es: () => import('./interface-catalogs/catalog-identity-es'),
  pt: () => import('./interface-catalogs/catalog-identity-pt'),
  de: () => import('./interface-catalogs/catalog-identity-de'),
  it: () => import('./interface-catalogs/catalog-identity-it'),
  ar: () => import('./interface-catalogs/catalog-identity-ar'),
};

const loaded = new Map<InterfaceLanguage, IdentityCatalog>();
const inFlight = new Map<InterfaceLanguage, Promise<IdentityCatalog>>();

export function loadIdentityCatalog(language: InterfaceLanguage): Promise<IdentityCatalog> {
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

export function translateIdentity<K extends IdentityCatalogKey>(language: InterfaceLanguage, key: K, ...params: TranslateIdentityArgs<K>): string;
export function translateIdentity(language: InterfaceLanguage, key: IdentityCatalogKey, params?: Readonly<Record<string, string>>): string {
  const catalog = loaded.get(language);
  if (catalog === undefined) {
    throw new Error(`Catalogue des changements d'identité « ${language} » lu avant d'être chargé (loadIdentityCatalog).`);
  }
  const text = catalog[key];
  if (params === undefined) return text;
  return text.replace(PLACEHOLDER, (whole, name: string) => params[name] ?? whole);
}

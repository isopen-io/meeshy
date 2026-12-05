import type FrenchProfileNext from './interface-catalogs/catalog-profile-next-fr';
import type { InterfaceLanguage } from './interface-language';

export type ProfileNextCatalogKey = keyof typeof FrenchProfileNext;

export type ProfileNextCatalog = Readonly<Record<ProfileNextCatalogKey, string>>;

type CatalogModule = { readonly default: ProfileNextCatalog };

const LOADERS: Readonly<Record<InterfaceLanguage, () => Promise<CatalogModule>>> = {
  fr: () => import('./interface-catalogs/catalog-profile-next-fr'),
  en: () => import('./interface-catalogs/catalog-profile-next-en'),
  es: () => import('./interface-catalogs/catalog-profile-next-es'),
  pt: () => import('./interface-catalogs/catalog-profile-next-pt'),
  de: () => import('./interface-catalogs/catalog-profile-next-de'),
  it: () => import('./interface-catalogs/catalog-profile-next-it'),
  ar: () => import('./interface-catalogs/catalog-profile-next-ar'),
};

const loaded = new Map<InterfaceLanguage, ProfileNextCatalog>();
const inFlight = new Map<InterfaceLanguage, Promise<ProfileNextCatalog>>();

export const loadedProfileNextCatalog = (language: InterfaceLanguage): ProfileNextCatalog | null => loaded.get(language) ?? null;

export function loadProfileNextCatalog(language: InterfaceLanguage): Promise<ProfileNextCatalog> {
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

export const fillProfileNext = (catalog: ProfileNextCatalog, key: ProfileNextCatalogKey, values: Readonly<Record<string, string>> = {}): string =>
  Object.entries(values).reduce((text, [name, value]) => text.replaceAll(`{${name}}`, value), catalog[key]);

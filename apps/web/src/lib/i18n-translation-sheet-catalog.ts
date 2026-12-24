/**
 * LES PHRASES DE LA FEUILLE DE TRADUCTION (K58, #26313), dans les sept langues — un `import()` par
 * langue, au premier geste qui ouvre la feuille. Une clé absente d'une langue ne compile pas ; un
 * catalogue lu avant d'être chargé lève.
 */
import type FrenchTranslationSheet from './interface-catalogs/catalog-translation-sheet-fr';
import type { InterfaceLanguage } from './interface-language';

export type TranslationSheetCatalogKey = keyof typeof FrenchTranslationSheet;

export type TranslationSheetCatalog = Readonly<Record<TranslationSheetCatalogKey, string>>;

type CatalogModule = { readonly default: TranslationSheetCatalog };

const LOADERS: Readonly<Record<InterfaceLanguage, () => Promise<CatalogModule>>> = {
  fr: () => import('./interface-catalogs/catalog-translation-sheet-fr'),
  en: () => import('./interface-catalogs/catalog-translation-sheet-en'),
  es: () => import('./interface-catalogs/catalog-translation-sheet-es'),
  pt: () => import('./interface-catalogs/catalog-translation-sheet-pt'),
  de: () => import('./interface-catalogs/catalog-translation-sheet-de'),
  it: () => import('./interface-catalogs/catalog-translation-sheet-it'),
  ar: () => import('./interface-catalogs/catalog-translation-sheet-ar'),
};

const loaded = new Map<InterfaceLanguage, TranslationSheetCatalog>();
const inFlight = new Map<InterfaceLanguage, Promise<TranslationSheetCatalog>>();

export const isTranslationSheetCatalogLoaded = (language: InterfaceLanguage): boolean => loaded.has(language);

export function loadTranslationSheetCatalog(language: InterfaceLanguage): Promise<TranslationSheetCatalog> {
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

export function translateTranslationSheet(language: InterfaceLanguage, key: TranslationSheetCatalogKey): string {
  const catalog = loaded.get(language);
  if (catalog === undefined) {
    throw new Error(`Catalogue de la feuille de traduction « ${language} » lu avant d'être chargé (loadTranslationSheetCatalog).`);
  }
  return catalog[key];
}

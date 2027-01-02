/**
 * LE CATALOGUE DE « VISIBILITÉ… » (#26974) — les mots de la modération qui change l'audience
 * d'une publication, dans les sept langues. Un `import()` par langue, chargé avec la loi des
 * niveaux (`loadVisibilityModeration`) pour qui modère seulement : le catalogue d'interface est
 * à son plafond (`budgets.json` › `interface_catalogs`).
 *
 * Aucun repli : une clé absente d'une langue est une erreur de compilation ; un catalogue lu
 * avant d'être chargé lève.
 */
import type FrenchModerationVisibility from './interface-catalogs/catalog-moderation-visibility-fr';
import type { InterfaceLanguage } from './interface-language';

type FrenchModerationVisibilityCatalog = typeof FrenchModerationVisibility;

export type ModerationVisibilityCatalogKey = keyof FrenchModerationVisibilityCatalog;

export type ModerationVisibilityCatalog = Readonly<Record<ModerationVisibilityCatalogKey, string>>;

type Placeholders<S extends string> = S extends `${string}{${infer Name}}${infer Rest}`
  ? Name | Placeholders<Rest>
  : never;

type TranslateModerationVisibilityArgs<K extends ModerationVisibilityCatalogKey> = [Placeholders<FrenchModerationVisibilityCatalog[K]>] extends [never]
  ? []
  : [params: Readonly<Record<Placeholders<FrenchModerationVisibilityCatalog[K]>, string>>];

type CatalogModule = { readonly default: ModerationVisibilityCatalog };

const LOADERS: Readonly<Record<InterfaceLanguage, () => Promise<CatalogModule>>> = {
  fr: () => import('./interface-catalogs/catalog-moderation-visibility-fr'),
  en: () => import('./interface-catalogs/catalog-moderation-visibility-en'),
  es: () => import('./interface-catalogs/catalog-moderation-visibility-es'),
  pt: () => import('./interface-catalogs/catalog-moderation-visibility-pt'),
  de: () => import('./interface-catalogs/catalog-moderation-visibility-de'),
  it: () => import('./interface-catalogs/catalog-moderation-visibility-it'),
  ar: () => import('./interface-catalogs/catalog-moderation-visibility-ar'),
};

const loaded = new Map<InterfaceLanguage, ModerationVisibilityCatalog>();
const inFlight = new Map<InterfaceLanguage, Promise<ModerationVisibilityCatalog>>();

export function loadModerationVisibilityCatalog(language: InterfaceLanguage): Promise<ModerationVisibilityCatalog> {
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

export function translateModerationVisibility<K extends ModerationVisibilityCatalogKey>(
  language: InterfaceLanguage,
  key: K,
  ...params: TranslateModerationVisibilityArgs<K>
): string;
export function translateModerationVisibility(
  language: InterfaceLanguage,
  key: ModerationVisibilityCatalogKey,
  params?: Readonly<Record<string, string>>,
): string {
  const catalog = loaded.get(language);
  if (catalog === undefined) {
    throw new Error(`Catalogue de la visibilité « ${language} » lu avant d'être chargé (loadModerationVisibilityCatalog).`);
  }
  const text = catalog[key];
  if (params === undefined) return text;
  return text.replace(PLACEHOLDER, (whole, name: string) => params[name] ?? whole);
}

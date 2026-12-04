/**
 * LE CATALOGUE DU LIEN « TOUT SUPPRIMER » DE MY KERNEL (#21482) — les libellés `kernelDestroy.*` de `/kernel/destroy`
 * (`routes/kernel-destroy.tsx`). Un `import()` par langue, chargé AVEC cette route (`routes/route-table.tsx`) et jamais
 * au démarrage : le catalogue d'interface est à son plafond (`budgets.json` › `interface_catalogs`).
 *
 * Aucun repli : une clé absente d'une langue est une erreur de compilation (`satisfies KernelDestroyCatalog`) et un
 * témoin rouge (`i18n-kernel-destroy-catalog.test.ts`) ; un catalogue lu avant d'être chargé lève.
 */
import type FrenchKernelDestroy from './interface-catalogs/catalog-kernel-destroy-fr';
import type { InterfaceLanguage } from './interface-language';

type FrenchKernelDestroyCatalog = typeof FrenchKernelDestroy;

export type KernelDestroyCatalogKey = keyof FrenchKernelDestroyCatalog;

export type KernelDestroyCatalog = Readonly<Record<KernelDestroyCatalogKey, string>>;

type Placeholders<S extends string> = S extends `${string}{${infer Name}}${infer Rest}` ? Name | Placeholders<Rest> : never;

type TranslateKernelDestroyArgs<K extends KernelDestroyCatalogKey> = [Placeholders<FrenchKernelDestroyCatalog[K]>] extends [never]
  ? []
  : [params: Readonly<Record<Placeholders<FrenchKernelDestroyCatalog[K]>, string>>];

type CatalogModule = { readonly default: KernelDestroyCatalog };

const LOADERS: Readonly<Record<InterfaceLanguage, () => Promise<CatalogModule>>> = {
  fr: () => import('./interface-catalogs/catalog-kernel-destroy-fr'),
  en: () => import('./interface-catalogs/catalog-kernel-destroy-en'),
  es: () => import('./interface-catalogs/catalog-kernel-destroy-es'),
  pt: () => import('./interface-catalogs/catalog-kernel-destroy-pt'),
  de: () => import('./interface-catalogs/catalog-kernel-destroy-de'),
  it: () => import('./interface-catalogs/catalog-kernel-destroy-it'),
  ar: () => import('./interface-catalogs/catalog-kernel-destroy-ar'),
};

const loaded = new Map<InterfaceLanguage, KernelDestroyCatalog>();
const inFlight = new Map<InterfaceLanguage, Promise<KernelDestroyCatalog>>();

export function loadKernelDestroyCatalog(language: InterfaceLanguage): Promise<KernelDestroyCatalog> {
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

export function translateKernelDestroy<K extends KernelDestroyCatalogKey>(language: InterfaceLanguage, key: K, ...params: TranslateKernelDestroyArgs<K>): string;
export function translateKernelDestroy(language: InterfaceLanguage, key: KernelDestroyCatalogKey, params?: Readonly<Record<string, string>>): string {
  const catalog = loaded.get(language);
  if (catalog === undefined) {
    throw new Error(`Catalogue du lien « tout supprimer » de My Kernel « ${language} » lu avant d'être chargé (loadKernelDestroyCatalog).`);
  }
  const text = catalog[key];
  if (params === undefined) return text;
  return text.replace(PLACEHOLDER, (whole, name: string) => params[name] ?? whole);
}

/**
 * LE CATALOGUE DE LA DISTANCE D'UN SANG (#18752, PRX-01) — les libellés `distance.*` : « à 3,2 km », « tout près »
 * de l'en-tête d'un direct, de la fiche et du profil, et leur forme lue (« Awa est à 3,2 kilomètres »). Même mécanique
 * que le mode de déplacement (`i18n-motion-catalog.ts`) : un `import()` par langue, chargé SEULEMENT quand un état est
 * servi — le catalogue d'interface est à son plafond (`budgets.json` › `interface_catalogs`).
 *
 * Aucun repli : une clé absente d'une langue est une erreur de compilation (`satisfies DistanceCatalog`) et un
 * témoin rouge ; un catalogue lu avant d'être chargé lève.
 */
import { useEffect, useState } from 'react';

import type FrenchDistance from './interface-catalogs/catalog-distance-fr';
import type { InterfaceLanguage } from './interface-language';

type FrenchDistanceCatalog = typeof FrenchDistance;

export type DistanceCatalogKey = keyof FrenchDistanceCatalog;

export type DistanceCatalog = Readonly<Record<DistanceCatalogKey, string>>;

type Placeholders<S extends string> = S extends `${string}{${infer Name}}${infer Rest}` ? Name | Placeholders<Rest> : never;

type TranslateArgs<K extends DistanceCatalogKey> = [Placeholders<FrenchDistanceCatalog[K]>] extends [never]
  ? []
  : [params: Readonly<Record<Placeholders<FrenchDistanceCatalog[K]>, string>>];

type CatalogModule = { readonly default: DistanceCatalog };

const LOADERS: Readonly<Record<InterfaceLanguage, () => Promise<CatalogModule>>> = {
  fr: () => import('./interface-catalogs/catalog-distance-fr'),
  en: () => import('./interface-catalogs/catalog-distance-en'),
  es: () => import('./interface-catalogs/catalog-distance-es'),
  pt: () => import('./interface-catalogs/catalog-distance-pt'),
  de: () => import('./interface-catalogs/catalog-distance-de'),
  it: () => import('./interface-catalogs/catalog-distance-it'),
  ar: () => import('./interface-catalogs/catalog-distance-ar'),
};

const PLACEHOLDER = /\{(\w+)\}/g;

const loaded = new Map<InterfaceLanguage, DistanceCatalog>();
const inFlight = new Map<InterfaceLanguage, Promise<DistanceCatalog>>();

export const isDistanceCatalogLoaded = (language: InterfaceLanguage): boolean => loaded.has(language);

export function loadDistanceCatalog(language: InterfaceLanguage): Promise<DistanceCatalog> {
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

export function translateDistance<K extends DistanceCatalogKey>(language: InterfaceLanguage, key: K, ...params: TranslateArgs<K>): string;
export function translateDistance(language: InterfaceLanguage, key: DistanceCatalogKey, params?: Readonly<Record<string, string>>): string {
  const catalog = loaded.get(language);
  if (catalog === undefined) {
    throw new Error(`Catalogue de la distance « ${language} » lu avant d'être chargé (loadDistanceCatalog).`);
  }
  const text = catalog[key];
  if (params === undefined) return text;
  return text.replace(PLACEHOLDER, (whole, name: string) => params[name] ?? whole);
}

/**
 * Le catalogue chargé à la demande : `false` tant qu'il n'est pas là, puis le rendu suivant le lit de façon
 * synchrone. `wanted` à `false` (aucun état servi) : rien ne se charge.
 */
export function useDistanceCatalog(language: InterfaceLanguage, wanted = true): boolean {
  const [, setLoaded] = useState<InterfaceLanguage | null>(null);
  const ready = isDistanceCatalogLoaded(language);
  useEffect(() => {
    if (!wanted || ready) return undefined;
    let live = true;
    loadDistanceCatalog(language).then(
      () => {
        if (live) setLoaded(language);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [wanted, ready, language]);
  return ready;
}

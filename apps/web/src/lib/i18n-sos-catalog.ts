/**
 * LE CATALOGUE DU SOS (#14148, SEC-01 ; accusé #21115, VIE-02) — les libellés `sos.*` : annonces de la pastille de
 * synchronisation, la carte d'un SOS en cours et ses deux accusés. Même mécanique que le catalogue de la chute
 * détectée : un `import()` par langue, chargé SEULEMENT quand un SOS est servi — le catalogue d'interface est à son
 * plafond (`budgets.json` › `interface_catalogs`), et un onglet sans SOS n'en paie rien.
 *
 * Aucun repli : une clé absente d'une langue est une erreur de compilation (`satisfies SosCatalog`) et un
 * témoin rouge ; un catalogue lu avant d'être chargé lève.
 */
import { useEffect, useState } from 'react';

import type FrenchSos from './interface-catalogs/catalog-sos-fr';
import type { InterfaceLanguage } from './interface-language';

type FrenchSosCatalog = typeof FrenchSos;

export type SosCatalogKey = keyof FrenchSosCatalog;

export type SosCatalog = Readonly<Record<SosCatalogKey, string>>;

type Placeholders<S extends string> = S extends `${string}{${infer Name}}${infer Rest}` ? Name | Placeholders<Rest> : never;

type TranslateArgs<K extends SosCatalogKey> = [Placeholders<FrenchSosCatalog[K]>] extends [never]
  ? []
  : [params: Readonly<Record<Placeholders<FrenchSosCatalog[K]>, string>>];

type CatalogModule = { readonly default: SosCatalog };

const LOADERS: Readonly<Record<InterfaceLanguage, () => Promise<CatalogModule>>> = {
  fr: () => import('./interface-catalogs/catalog-sos-fr'),
  en: () => import('./interface-catalogs/catalog-sos-en'),
  es: () => import('./interface-catalogs/catalog-sos-es'),
  pt: () => import('./interface-catalogs/catalog-sos-pt'),
  de: () => import('./interface-catalogs/catalog-sos-de'),
  it: () => import('./interface-catalogs/catalog-sos-it'),
  ar: () => import('./interface-catalogs/catalog-sos-ar'),
};

const PLACEHOLDER = /\{(\w+)\}/g;

const loaded = new Map<InterfaceLanguage, SosCatalog>();
const inFlight = new Map<InterfaceLanguage, Promise<SosCatalog>>();

export const isSosCatalogLoaded = (language: InterfaceLanguage): boolean => loaded.has(language);

export function loadSosCatalog(language: InterfaceLanguage): Promise<SosCatalog> {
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

export function translateSos<K extends SosCatalogKey>(language: InterfaceLanguage, key: K, ...params: TranslateArgs<K>): string;
export function translateSos(language: InterfaceLanguage, key: SosCatalogKey, params?: Readonly<Record<string, string>>): string {
  const catalog = loaded.get(language);
  if (catalog === undefined) {
    throw new Error(`Catalogue du SOS « ${language} » lu avant d'être chargé (loadSosCatalog).`);
  }
  const text = catalog[key];
  if (params === undefined) return text;
  return text.replace(PLACEHOLDER, (whole, name: string) => params[name] ?? whole);
}

/**
 * Le catalogue chargé à la demande : `false` tant qu'il n'est pas là, puis le rendu suivant le lit de façon
 * synchrone. `wanted` à `false` (aucun SOS servi) : rien ne se charge.
 */
export function useSosCatalog(language: InterfaceLanguage, wanted = true): boolean {
  const [, setLoaded] = useState<InterfaceLanguage | null>(null);
  const ready = isSosCatalogLoaded(language);
  useEffect(() => {
    if (!wanted || ready) return undefined;
    let live = true;
    loadSosCatalog(language).then(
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

/**
 * LE CATALOGUE DE « JE NE ME SENS PAS BIEN » (#18749, SAN-02) — les libellés `unwell.*` : la section de « Moi » (l'accord
 * et le geste), « Ne se sent pas bien depuis 14:10 » de l'en-tête d'un direct, de la fiche et du profil, l'annonce de la
 * pastille et le réglage par personne. Même mécanique que le sommeil (`i18n-sleep-catalog.ts`) : un `import()` par
 * langue, chargé SEULEMENT quand un état est servi ou qu'un réglage s'ouvre.
 *
 * Aucun repli : une clé absente d'une langue est une erreur de compilation (`satisfies UnwellCatalog`) et un témoin
 * rouge ; un catalogue lu avant d'être chargé lève.
 */
import { useEffect, useState } from 'react';

import type FrenchUnwell from './interface-catalogs/catalog-unwell-fr';
import type { InterfaceLanguage } from './interface-language';

type FrenchUnwellCatalog = typeof FrenchUnwell;

export type UnwellCatalogKey = keyof FrenchUnwellCatalog;

export type UnwellCatalog = Readonly<Record<UnwellCatalogKey, string>>;

type Placeholders<S extends string> = S extends `${string}{${infer Name}}${infer Rest}` ? Name | Placeholders<Rest> : never;

type TranslateArgs<K extends UnwellCatalogKey> = [Placeholders<FrenchUnwellCatalog[K]>] extends [never]
  ? []
  : [params: Readonly<Record<Placeholders<FrenchUnwellCatalog[K]>, string>>];

type CatalogModule = { readonly default: UnwellCatalog };

const LOADERS: Readonly<Record<InterfaceLanguage, () => Promise<CatalogModule>>> = {
  fr: () => import('./interface-catalogs/catalog-unwell-fr'),
  en: () => import('./interface-catalogs/catalog-unwell-en'),
  es: () => import('./interface-catalogs/catalog-unwell-es'),
  pt: () => import('./interface-catalogs/catalog-unwell-pt'),
  de: () => import('./interface-catalogs/catalog-unwell-de'),
  it: () => import('./interface-catalogs/catalog-unwell-it'),
  ar: () => import('./interface-catalogs/catalog-unwell-ar'),
};

const PLACEHOLDER = /\{(\w+)\}/g;

const loaded = new Map<InterfaceLanguage, UnwellCatalog>();
const inFlight = new Map<InterfaceLanguage, Promise<UnwellCatalog>>();

export const isUnwellCatalogLoaded = (language: InterfaceLanguage): boolean => loaded.has(language);

export function loadUnwellCatalog(language: InterfaceLanguage): Promise<UnwellCatalog> {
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

export function translateUnwell<K extends UnwellCatalogKey>(language: InterfaceLanguage, key: K, ...params: TranslateArgs<K>): string;
export function translateUnwell(language: InterfaceLanguage, key: UnwellCatalogKey, params?: Readonly<Record<string, string>>): string {
  const catalog = loaded.get(language);
  if (catalog === undefined) {
    throw new Error(`Catalogue de « je ne me sens pas bien » « ${language} » lu avant d'être chargé (loadUnwellCatalog).`);
  }
  const text = catalog[key];
  if (params === undefined) return text;
  return text.replace(PLACEHOLDER, (whole, name: string) => params[name] ?? whole);
}

/**
 * Le catalogue chargé à la demande : `false` tant qu'il n'est pas là, puis le rendu suivant le lit de façon
 * synchrone. `wanted` à `false` (aucun état servi) : rien ne se charge.
 */
export function useUnwellCatalog(language: InterfaceLanguage, wanted = true): boolean {
  const [, setLoaded] = useState<InterfaceLanguage | null>(null);
  const ready = isUnwellCatalogLoaded(language);
  useEffect(() => {
    if (!wanted || ready) return undefined;
    let live = true;
    loadUnwellCatalog(language).then(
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

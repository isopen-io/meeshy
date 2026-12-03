/**
 * LE CATALOGUE DE L'HEURE LOCALE D'UN AMI (#18739, TEL-03) — les libellés `localTime.*` : la ligne de l'en-tête d'un
 * direct, celle de la fiche et du profil, l'annonce de la pastille et le réglage de « Moi ». Même mécanique
 * qu'« en appel » (`i18n-phone-call-catalog.ts`) : un `import()` par langue, chargé SEULEMENT quand une heure est
 * servie ou qu'un réglage s'ouvre — le catalogue d'interface est à son plafond (`budgets.json` ›
 * `interface_catalogs`), et une liste sans Ami au loin n'en paie rien.
 *
 * Aucun repli : une clé absente d'une langue est une erreur de compilation (`satisfies LocalTimeCatalog`) et un
 * témoin rouge ; un catalogue lu avant d'être chargé lève.
 */
import { useEffect, useState } from 'react';

import type FrenchLocalTime from './interface-catalogs/catalog-local-time-fr';
import type { InterfaceLanguage } from './interface-language';

type FrenchLocalTimeCatalog = typeof FrenchLocalTime;

export type LocalTimeCatalogKey = keyof FrenchLocalTimeCatalog;

export type LocalTimeCatalog = Readonly<Record<LocalTimeCatalogKey, string>>;

type Placeholders<S extends string> = S extends `${string}{${infer Name}}${infer Rest}` ? Name | Placeholders<Rest> : never;

type TranslateArgs<K extends LocalTimeCatalogKey> = [Placeholders<FrenchLocalTimeCatalog[K]>] extends [never]
  ? []
  : [params: Readonly<Record<Placeholders<FrenchLocalTimeCatalog[K]>, string>>];

type CatalogModule = { readonly default: LocalTimeCatalog };

const LOADERS: Readonly<Record<InterfaceLanguage, () => Promise<CatalogModule>>> = {
  fr: () => import('./interface-catalogs/catalog-local-time-fr'),
  en: () => import('./interface-catalogs/catalog-local-time-en'),
  es: () => import('./interface-catalogs/catalog-local-time-es'),
  pt: () => import('./interface-catalogs/catalog-local-time-pt'),
  de: () => import('./interface-catalogs/catalog-local-time-de'),
  it: () => import('./interface-catalogs/catalog-local-time-it'),
  ar: () => import('./interface-catalogs/catalog-local-time-ar'),
};

const PLACEHOLDER = /\{(\w+)\}/g;

const loaded = new Map<InterfaceLanguage, LocalTimeCatalog>();
const inFlight = new Map<InterfaceLanguage, Promise<LocalTimeCatalog>>();

export const isLocalTimeCatalogLoaded = (language: InterfaceLanguage): boolean => loaded.has(language);

export function loadLocalTimeCatalog(language: InterfaceLanguage): Promise<LocalTimeCatalog> {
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

export function translateLocalTime<K extends LocalTimeCatalogKey>(language: InterfaceLanguage, key: K, ...params: TranslateArgs<K>): string;
export function translateLocalTime(language: InterfaceLanguage, key: LocalTimeCatalogKey, params?: Readonly<Record<string, string>>): string {
  const catalog = loaded.get(language);
  if (catalog === undefined) {
    throw new Error(`Catalogue de l’heure locale « ${language} » lu avant d'être chargé (loadLocalTimeCatalog).`);
  }
  const text = catalog[key];
  if (params === undefined) return text;
  return text.replace(PLACEHOLDER, (whole, name: string) => params[name] ?? whole);
}

/**
 * Le catalogue chargé à la demande : `false` tant qu'il n'est pas là, puis le rendu suivant le lit de façon
 * synchrone. `wanted` à `false` (aucune heure servie) : rien ne se charge.
 */
export function useLocalTimeCatalog(language: InterfaceLanguage, wanted = true): boolean {
  const [, setLoaded] = useState<InterfaceLanguage | null>(null);
  const ready = isLocalTimeCatalogLoaded(language);
  useEffect(() => {
    if (!wanted || ready) return undefined;
    let live = true;
    loadLocalTimeCatalog(language).then(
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

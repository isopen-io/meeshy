/**
 * LE CATALOGUE DE « DISPO POUR UN APPEL » (#18743, TEL-07) — les libellés `callAvailability.*` : la section de « Moi »
 * (« 1 heure », « Ce soir », « Dispo jusqu'à 18:30 », « Plus dispo »), « Dispo pour un appel jusqu'à 18:30 » de l'en-tête
 * d'un direct, de la fiche et du profil, l'annonce de la pastille et le réglage par personne. Même mécanique que les pas
 * du jour (`i18n-steps-catalog.ts`) : un `import()` par langue, chargé SEULEMENT quand un état est servi ou qu'un réglage
 * s'ouvre.
 *
 * Aucun repli : une clé absente d'une langue est une erreur de compilation (`satisfies CallAvailabilityCatalog`) et un
 * témoin rouge ; un catalogue lu avant d'être chargé lève.
 */
import { useEffect, useState } from 'react';

import type FrenchCallAvailability from './interface-catalogs/catalog-call-availability-fr';
import type { InterfaceLanguage } from './interface-language';

type FrenchCallAvailabilityCatalog = typeof FrenchCallAvailability;

export type CallAvailabilityCatalogKey = keyof FrenchCallAvailabilityCatalog;

export type CallAvailabilityCatalog = Readonly<Record<CallAvailabilityCatalogKey, string>>;

type Placeholders<S extends string> = S extends `${string}{${infer Name}}${infer Rest}` ? Name | Placeholders<Rest> : never;

type TranslateArgs<K extends CallAvailabilityCatalogKey> = [Placeholders<FrenchCallAvailabilityCatalog[K]>] extends [never]
  ? []
  : [params: Readonly<Record<Placeholders<FrenchCallAvailabilityCatalog[K]>, string>>];

type CatalogModule = { readonly default: CallAvailabilityCatalog };

const LOADERS: Readonly<Record<InterfaceLanguage, () => Promise<CatalogModule>>> = {
  fr: () => import('./interface-catalogs/catalog-call-availability-fr'),
  en: () => import('./interface-catalogs/catalog-call-availability-en'),
  es: () => import('./interface-catalogs/catalog-call-availability-es'),
  pt: () => import('./interface-catalogs/catalog-call-availability-pt'),
  de: () => import('./interface-catalogs/catalog-call-availability-de'),
  it: () => import('./interface-catalogs/catalog-call-availability-it'),
  ar: () => import('./interface-catalogs/catalog-call-availability-ar'),
};

const PLACEHOLDER = /\{(\w+)\}/g;

const loaded = new Map<InterfaceLanguage, CallAvailabilityCatalog>();
const inFlight = new Map<InterfaceLanguage, Promise<CallAvailabilityCatalog>>();

export const isCallAvailabilityCatalogLoaded = (language: InterfaceLanguage): boolean => loaded.has(language);

export function loadCallAvailabilityCatalog(language: InterfaceLanguage): Promise<CallAvailabilityCatalog> {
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

export function translateCallAvailability<K extends CallAvailabilityCatalogKey>(language: InterfaceLanguage, key: K, ...params: TranslateArgs<K>): string;
export function translateCallAvailability(language: InterfaceLanguage, key: CallAvailabilityCatalogKey, params?: Readonly<Record<string, string>>): string {
  const catalog = loaded.get(language);
  if (catalog === undefined) {
    throw new Error(`Catalogue de « dispo pour un appel » « ${language} » lu avant d'être chargé (loadCallAvailabilityCatalog).`);
  }
  const text = catalog[key];
  if (params === undefined) return text;
  return text.replace(PLACEHOLDER, (whole, name: string) => params[name] ?? whole);
}

/**
 * Le catalogue chargé à la demande : `false` tant qu'il n'est pas là, puis le rendu suivant le lit de façon
 * synchrone. `wanted` à `false` (aucun état servi) : rien ne se charge.
 */
export function useCallAvailabilityCatalog(language: InterfaceLanguage, wanted = true): boolean {
  const [, setLoaded] = useState<InterfaceLanguage | null>(null);
  const ready = isCallAvailabilityCatalogLoaded(language);
  useEffect(() => {
    if (!wanted || ready) return undefined;
    let live = true;
    loadCallAvailabilityCatalog(language).then(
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

/**
 * LE CATALOGUE DU SOMMEIL DÉDUIT (#18740, TEL-04) — les libellés `sleep.*` : « Dort depuis 23:40 » de l'en-tête d'un
 * direct, de la fiche et du profil, l'annonce du réveil sur la pastille, l'accord global « Partager mon sommeil » de
 * « Moi », l'accord par personne et la correction à la main. Même mécanique qu'« en appel »
 * (`i18n-phone-call-catalog.ts`) : un `import()` par langue, chargé SEULEMENT quand un état est servi ou qu'un réglage
 * s'ouvre — le catalogue d'interface est à son plafond (`budgets.json` › `interface_catalogs`).
 *
 * Aucun repli : une clé absente d'une langue est une erreur de compilation (`satisfies SleepCatalog`) et un
 * témoin rouge ; un catalogue lu avant d'être chargé lève.
 */
import { useEffect, useState } from 'react';

import type FrenchSleep from './interface-catalogs/catalog-sleep-fr';
import type { InterfaceLanguage } from './interface-language';

type FrenchSleepCatalog = typeof FrenchSleep;

export type SleepCatalogKey = keyof FrenchSleepCatalog;

export type SleepCatalog = Readonly<Record<SleepCatalogKey, string>>;

type Placeholders<S extends string> = S extends `${string}{${infer Name}}${infer Rest}` ? Name | Placeholders<Rest> : never;

type TranslateArgs<K extends SleepCatalogKey> = [Placeholders<FrenchSleepCatalog[K]>] extends [never]
  ? []
  : [params: Readonly<Record<Placeholders<FrenchSleepCatalog[K]>, string>>];

type CatalogModule = { readonly default: SleepCatalog };

const LOADERS: Readonly<Record<InterfaceLanguage, () => Promise<CatalogModule>>> = {
  fr: () => import('./interface-catalogs/catalog-sleep-fr'),
  en: () => import('./interface-catalogs/catalog-sleep-en'),
  es: () => import('./interface-catalogs/catalog-sleep-es'),
  pt: () => import('./interface-catalogs/catalog-sleep-pt'),
  de: () => import('./interface-catalogs/catalog-sleep-de'),
  it: () => import('./interface-catalogs/catalog-sleep-it'),
  ar: () => import('./interface-catalogs/catalog-sleep-ar'),
};

const PLACEHOLDER = /\{(\w+)\}/g;

const loaded = new Map<InterfaceLanguage, SleepCatalog>();
const inFlight = new Map<InterfaceLanguage, Promise<SleepCatalog>>();

export const isSleepCatalogLoaded = (language: InterfaceLanguage): boolean => loaded.has(language);

export function loadSleepCatalog(language: InterfaceLanguage): Promise<SleepCatalog> {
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

export function translateSleep<K extends SleepCatalogKey>(language: InterfaceLanguage, key: K, ...params: TranslateArgs<K>): string;
export function translateSleep(language: InterfaceLanguage, key: SleepCatalogKey, params?: Readonly<Record<string, string>>): string {
  const catalog = loaded.get(language);
  if (catalog === undefined) {
    throw new Error(`Catalogue du sommeil « ${language} » lu avant d'être chargé (loadSleepCatalog).`);
  }
  const text = catalog[key];
  if (params === undefined) return text;
  return text.replace(PLACEHOLDER, (whole, name: string) => params[name] ?? whole);
}

/**
 * Le catalogue chargé à la demande : `false` tant qu'il n'est pas là, puis le rendu suivant le lit de façon
 * synchrone. `wanted` à `false` (aucun état servi) : rien ne se charge.
 */
export function useSleepCatalog(language: InterfaceLanguage, wanted = true): boolean {
  const [, setLoaded] = useState<InterfaceLanguage | null>(null);
  const ready = isSleepCatalogLoaded(language);
  useEffect(() => {
    if (!wanted || ready) return undefined;
    let live = true;
    loadSleepCatalog(language).then(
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

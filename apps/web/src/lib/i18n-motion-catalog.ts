/**
 * LE CATALOGUE DU MODE DE DÉPLACEMENT (#18742, TEL-06 ; ACT-02 #18754) — les libellés `motion.*` : « À pied depuis
 * 10 min » de l'en-tête d'un direct, de la fiche et du profil, la coupure globale « Partager mon mode de déplacement »
 * de « Moi », l'accord par personne et l'avertissement « peut-être au volant » avant un appel. Même mécanique que le
 * sommeil (`i18n-sleep-catalog.ts`) : un `import()` par langue, chargé SEULEMENT quand un état est servi, qu'un
 * réglage s'ouvre ou qu'un appel attend son avertissement — le catalogue d'interface est à son plafond
 * (`budgets.json` › `interface_catalogs`).
 *
 * Aucun repli : une clé absente d'une langue est une erreur de compilation (`satisfies MotionCatalog`) et un
 * témoin rouge ; un catalogue lu avant d'être chargé lève.
 */
import { useEffect, useState } from 'react';

import type FrenchMotion from './interface-catalogs/catalog-motion-fr';
import type { InterfaceLanguage } from './interface-language';

type FrenchMotionCatalog = typeof FrenchMotion;

export type MotionCatalogKey = keyof FrenchMotionCatalog;

export type MotionCatalog = Readonly<Record<MotionCatalogKey, string>>;

type Placeholders<S extends string> = S extends `${string}{${infer Name}}${infer Rest}` ? Name | Placeholders<Rest> : never;

type TranslateArgs<K extends MotionCatalogKey> = [Placeholders<FrenchMotionCatalog[K]>] extends [never]
  ? []
  : [params: Readonly<Record<Placeholders<FrenchMotionCatalog[K]>, string>>];

type CatalogModule = { readonly default: MotionCatalog };

const LOADERS: Readonly<Record<InterfaceLanguage, () => Promise<CatalogModule>>> = {
  fr: () => import('./interface-catalogs/catalog-motion-fr'),
  en: () => import('./interface-catalogs/catalog-motion-en'),
  es: () => import('./interface-catalogs/catalog-motion-es'),
  pt: () => import('./interface-catalogs/catalog-motion-pt'),
  de: () => import('./interface-catalogs/catalog-motion-de'),
  it: () => import('./interface-catalogs/catalog-motion-it'),
  ar: () => import('./interface-catalogs/catalog-motion-ar'),
};

const PLACEHOLDER = /\{(\w+)\}/g;

const loaded = new Map<InterfaceLanguage, MotionCatalog>();
const inFlight = new Map<InterfaceLanguage, Promise<MotionCatalog>>();

export const isMotionCatalogLoaded = (language: InterfaceLanguage): boolean => loaded.has(language);

export function loadMotionCatalog(language: InterfaceLanguage): Promise<MotionCatalog> {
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

export function translateMotion<K extends MotionCatalogKey>(language: InterfaceLanguage, key: K, ...params: TranslateArgs<K>): string;
export function translateMotion(language: InterfaceLanguage, key: MotionCatalogKey, params?: Readonly<Record<string, string>>): string {
  const catalog = loaded.get(language);
  if (catalog === undefined) {
    throw new Error(`Catalogue du mode de déplacement « ${language} » lu avant d'être chargé (loadMotionCatalog).`);
  }
  const text = catalog[key];
  if (params === undefined) return text;
  return text.replace(PLACEHOLDER, (whole, name: string) => params[name] ?? whole);
}

/**
 * Le catalogue chargé à la demande : `false` tant qu'il n'est pas là, puis le rendu suivant le lit de façon
 * synchrone. `wanted` à `false` (aucun état servi) : rien ne se charge.
 */
export function useMotionCatalog(language: InterfaceLanguage, wanted = true): boolean {
  const [, setLoaded] = useState<InterfaceLanguage | null>(null);
  const ready = isMotionCatalogLoaded(language);
  useEffect(() => {
    if (!wanted || ready) return undefined;
    let live = true;
    loadMotionCatalog(language).then(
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

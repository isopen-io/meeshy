/**
 * LE CATALOGUE DE MES PAS DU JOUR (#18750, SAN-04) — les libellés `steps.*` : la section de « Moi » (l'accord : ce qui
 * part, à qui, combien de temps, ce que Meeshy voit, d'où viennent les pas, comment l'arrêter), « 6 400 pas · 4,2 km
 * aujourd'hui » de l'en-tête d'un direct, de la fiche et du profil, sa forme lue et le réglage par personne. Même
 * mécanique que « je ne me sens pas bien » (`i18n-unwell-catalog.ts`) : un `import()` par langue, chargé SEULEMENT
 * quand un état est servi ou qu'un réglage s'ouvre.
 *
 * Aucun repli : une clé absente d'une langue est une erreur de compilation (`satisfies StepsCatalog`) et un témoin
 * rouge ; un catalogue lu avant d'être chargé lève.
 */
import { useEffect, useState } from 'react';

import type FrenchSteps from './interface-catalogs/catalog-steps-fr';
import type { InterfaceLanguage } from './interface-language';

type FrenchStepsCatalog = typeof FrenchSteps;

export type StepsCatalogKey = keyof FrenchStepsCatalog;

export type StepsCatalog = Readonly<Record<StepsCatalogKey, string>>;

type Placeholders<S extends string> = S extends `${string}{${infer Name}}${infer Rest}` ? Name | Placeholders<Rest> : never;

type TranslateArgs<K extends StepsCatalogKey> = [Placeholders<FrenchStepsCatalog[K]>] extends [never]
  ? []
  : [params: Readonly<Record<Placeholders<FrenchStepsCatalog[K]>, string>>];

type CatalogModule = { readonly default: StepsCatalog };

const LOADERS: Readonly<Record<InterfaceLanguage, () => Promise<CatalogModule>>> = {
  fr: () => import('./interface-catalogs/catalog-steps-fr'),
  en: () => import('./interface-catalogs/catalog-steps-en'),
  es: () => import('./interface-catalogs/catalog-steps-es'),
  pt: () => import('./interface-catalogs/catalog-steps-pt'),
  de: () => import('./interface-catalogs/catalog-steps-de'),
  it: () => import('./interface-catalogs/catalog-steps-it'),
  ar: () => import('./interface-catalogs/catalog-steps-ar'),
};

const PLACEHOLDER = /\{(\w+)\}/g;

const loaded = new Map<InterfaceLanguage, StepsCatalog>();
const inFlight = new Map<InterfaceLanguage, Promise<StepsCatalog>>();

export const isStepsCatalogLoaded = (language: InterfaceLanguage): boolean => loaded.has(language);

export function loadStepsCatalog(language: InterfaceLanguage): Promise<StepsCatalog> {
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

export function translateSteps<K extends StepsCatalogKey>(language: InterfaceLanguage, key: K, ...params: TranslateArgs<K>): string;
export function translateSteps(language: InterfaceLanguage, key: StepsCatalogKey, params?: Readonly<Record<string, string>>): string {
  const catalog = loaded.get(language);
  if (catalog === undefined) {
    throw new Error(`Catalogue des pas du jour « ${language} » lu avant d'être chargé (loadStepsCatalog).`);
  }
  const text = catalog[key];
  if (params === undefined) return text;
  return text.replace(PLACEHOLDER, (whole, name: string) => params[name] ?? whole);
}

/**
 * Le catalogue chargé à la demande : `false` tant qu'il n'est pas là, puis le rendu suivant le lit de façon
 * synchrone. `wanted` à `false` (aucun état servi) : rien ne se charge.
 */
export function useStepsCatalog(language: InterfaceLanguage, wanted = true): boolean {
  const [, setLoaded] = useState<InterfaceLanguage | null>(null);
  const ready = isStepsCatalogLoaded(language);
  useEffect(() => {
    if (!wanted || ready) return undefined;
    let live = true;
    loadStepsCatalog(language).then(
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

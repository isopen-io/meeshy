/**
 * LE CATALOGUE DES DROITS DE SA VOIX (#16419) — les libellés `voiceRights.*`
 * de la section Réglages › Voix et de la note sous un vocal, dans les sept
 * langues du produit. Même mécanique que `i18n-circle-notify-catalog.ts` : un
 * `import()` par langue, jamais au démarrage — le catalogue d'interface est à
 * son plafond (`budgets.json` › `interface_catalogs`).
 *
 * Aucun repli : une clé absente d'une langue est une erreur de compilation
 * (`satisfies VoiceRightsCatalog`) et un témoin rouge ; un catalogue lu avant
 * d'être chargé lève.
 */
import { useEffect, useState } from 'react';

import type FrenchVoiceRights from './interface-catalogs/catalog-voice-rights-fr';
import type { InterfaceLanguage } from './interface-language';

export type VoiceRightsCatalogKey = keyof typeof FrenchVoiceRights;

export type VoiceRightsCatalog = Readonly<Record<VoiceRightsCatalogKey, string>>;

type CatalogModule = { readonly default: VoiceRightsCatalog };

const LOADERS: Readonly<Record<InterfaceLanguage, () => Promise<CatalogModule>>> = {
  fr: () => import('./interface-catalogs/catalog-voice-rights-fr'),
  en: () => import('./interface-catalogs/catalog-voice-rights-en'),
  es: () => import('./interface-catalogs/catalog-voice-rights-es'),
  pt: () => import('./interface-catalogs/catalog-voice-rights-pt'),
  de: () => import('./interface-catalogs/catalog-voice-rights-de'),
  it: () => import('./interface-catalogs/catalog-voice-rights-it'),
  ar: () => import('./interface-catalogs/catalog-voice-rights-ar'),
};

const loaded = new Map<InterfaceLanguage, VoiceRightsCatalog>();
const inFlight = new Map<InterfaceLanguage, Promise<VoiceRightsCatalog>>();

export const isVoiceRightsCatalogLoaded = (language: InterfaceLanguage): boolean => loaded.has(language);

export function loadVoiceRightsCatalog(language: InterfaceLanguage): Promise<VoiceRightsCatalog> {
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

export function translateVoiceRights(language: InterfaceLanguage, key: VoiceRightsCatalogKey): string {
  const catalog = loaded.get(language);
  if (catalog === undefined) {
    throw new Error(`Catalogue « Voix » « ${language} » lu avant d'être chargé (loadVoiceRightsCatalog).`);
  }
  return catalog[key];
}

/** Chargé à la demande : `false` tant qu'il n'est pas là ; `wanted` à `false` (aucune voix servie), rien ne se charge. */
export function useVoiceRightsCatalog(language: InterfaceLanguage, wanted = true): boolean {
  const [, setLoaded] = useState<InterfaceLanguage | null>(null);
  const ready = isVoiceRightsCatalogLoaded(language);
  useEffect(() => {
    if (!wanted || ready) return undefined;
    let live = true;
    loadVoiceRightsCatalog(language).then(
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

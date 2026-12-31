/**
 * LE CATALOGUE DE LA VOIE TÉLÉPHONE (#6650) — les libellés `phoneRecovery.*` : mot de passe oublié par SMS
 * (`components/phone-recovery.tsx`) et numéro repris à l'inscription (`components/phone-transfer-dialog.tsx`). Un
 * `import()` par langue, chargé AVEC le geste qui ouvre l'une ou l'autre : le catalogue d'interface est à son plafond.
 *
 * Aucun repli : une clé absente d'une langue est une erreur de compilation et un témoin rouge ; un catalogue lu avant
 * d'être chargé lève.
 */
import type FrenchPhoneRecovery from './interface-catalogs/catalog-phone-recovery-fr';
import type { InterfaceLanguage } from './interface-language';

type FrenchPhoneRecoveryCatalog = typeof FrenchPhoneRecovery;

export type PhoneRecoveryCatalogKey = keyof FrenchPhoneRecoveryCatalog;

export type PhoneRecoveryCatalog = Readonly<Record<PhoneRecoveryCatalogKey, string>>;

type Placeholders<S extends string> = S extends `${string}{${infer Name}}${infer Rest}` ? Name | Placeholders<Rest> : never;

type TranslatePhoneRecoveryArgs<K extends PhoneRecoveryCatalogKey> = [Placeholders<FrenchPhoneRecoveryCatalog[K]>] extends [never]
  ? []
  : [params: Readonly<Record<Placeholders<FrenchPhoneRecoveryCatalog[K]>, string>>];

type CatalogModule = { readonly default: PhoneRecoveryCatalog };

const LOADERS: Readonly<Record<InterfaceLanguage, () => Promise<CatalogModule>>> = {
  fr: () => import('./interface-catalogs/catalog-phone-recovery-fr'),
  en: () => import('./interface-catalogs/catalog-phone-recovery-en'),
  es: () => import('./interface-catalogs/catalog-phone-recovery-es'),
  pt: () => import('./interface-catalogs/catalog-phone-recovery-pt'),
  de: () => import('./interface-catalogs/catalog-phone-recovery-de'),
  it: () => import('./interface-catalogs/catalog-phone-recovery-it'),
  ar: () => import('./interface-catalogs/catalog-phone-recovery-ar'),
};

const loaded = new Map<InterfaceLanguage, PhoneRecoveryCatalog>();
const inFlight = new Map<InterfaceLanguage, Promise<PhoneRecoveryCatalog>>();

export function loadPhoneRecoveryCatalog(language: InterfaceLanguage): Promise<PhoneRecoveryCatalog> {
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

export function translatePhoneRecovery<K extends PhoneRecoveryCatalogKey>(language: InterfaceLanguage, key: K, ...params: TranslatePhoneRecoveryArgs<K>): string;
export function translatePhoneRecovery(language: InterfaceLanguage, key: PhoneRecoveryCatalogKey, params?: Readonly<Record<string, string>>): string {
  const catalog = loaded.get(language);
  if (catalog === undefined) {
    throw new Error(`Catalogue de la voie téléphone « ${language} » lu avant d'être chargé (loadPhoneRecoveryCatalog).`);
  }
  const text = catalog[key];
  if (params === undefined) return text;
  return text.replace(PLACEHOLDER, (whole, name: string) => params[name] ?? whole);
}

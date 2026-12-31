/**
 * LE CATALOGUE DU LIEN « NE PLUS RECEVOIR D'INVITATION » — les libellés `invitationOptOut.*` de `/invitations/opt-out`
 * (`routes/invitation-opt-out.tsx`). Un `import()` par langue, chargé AVEC cette route (`routes/route-table.tsx`) et jamais
 * au démarrage : le catalogue d'interface est à son plafond (`budgets.json` › `interface_catalogs`).
 *
 * Aucun repli : une clé absente d'une langue est une erreur de compilation (`satisfies InvitationOptOutCatalog`) et un
 * témoin rouge (`i18n-invitation-opt-out-catalog.test.ts`) ; un catalogue lu avant d'être chargé lève.
 */
import type FrenchInvitationOptOut from './interface-catalogs/catalog-invitation-opt-out-fr';
import type { InterfaceLanguage } from './interface-language';

type FrenchInvitationOptOutCatalog = typeof FrenchInvitationOptOut;

export type InvitationOptOutCatalogKey = keyof FrenchInvitationOptOutCatalog;

export type InvitationOptOutCatalog = Readonly<Record<InvitationOptOutCatalogKey, string>>;

type Placeholders<S extends string> = S extends `${string}{${infer Name}}${infer Rest}` ? Name | Placeholders<Rest> : never;

type TranslateInvitationOptOutArgs<K extends InvitationOptOutCatalogKey> = [Placeholders<FrenchInvitationOptOutCatalog[K]>] extends [never]
  ? []
  : [params: Readonly<Record<Placeholders<FrenchInvitationOptOutCatalog[K]>, string>>];

type CatalogModule = { readonly default: InvitationOptOutCatalog };

const LOADERS: Readonly<Record<InterfaceLanguage, () => Promise<CatalogModule>>> = {
  fr: () => import('./interface-catalogs/catalog-invitation-opt-out-fr'),
  en: () => import('./interface-catalogs/catalog-invitation-opt-out-en'),
  es: () => import('./interface-catalogs/catalog-invitation-opt-out-es'),
  pt: () => import('./interface-catalogs/catalog-invitation-opt-out-pt'),
  de: () => import('./interface-catalogs/catalog-invitation-opt-out-de'),
  it: () => import('./interface-catalogs/catalog-invitation-opt-out-it'),
  ar: () => import('./interface-catalogs/catalog-invitation-opt-out-ar'),
};

const loaded = new Map<InterfaceLanguage, InvitationOptOutCatalog>();
const inFlight = new Map<InterfaceLanguage, Promise<InvitationOptOutCatalog>>();

export function loadInvitationOptOutCatalog(language: InterfaceLanguage): Promise<InvitationOptOutCatalog> {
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

export function translateInvitationOptOut<K extends InvitationOptOutCatalogKey>(language: InterfaceLanguage, key: K, ...params: TranslateInvitationOptOutArgs<K>): string;
export function translateInvitationOptOut(language: InterfaceLanguage, key: InvitationOptOutCatalogKey, params?: Readonly<Record<string, string>>): string {
  const catalog = loaded.get(language);
  if (catalog === undefined) {
    throw new Error(`Catalogue du lien « ne plus recevoir d'invitation » « ${language} » lu avant d'être chargé (loadInvitationOptOutCatalog).`);
  }
  const text = catalog[key];
  if (params === undefined) return text;
  return text.replace(PLACEHOLDER, (whole, name: string) => params[name] ?? whole);
}

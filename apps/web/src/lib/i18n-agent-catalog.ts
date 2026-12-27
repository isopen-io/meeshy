/**
 * LE CATALOGUE DE L'AGENT MEESHY (#24284) — les libellés `agent.*` de Réglages › Agent Meeshy, dans
 * les sept langues du produit. Même mécanique que `i18n-voice-rights-catalog.ts` : un `import()` par
 * langue, jamais au démarrage — le catalogue d'interface est à son plafond
 * (`budgets.json` › `interface_catalogs`).
 *
 * Aucun repli : une clé absente d'une langue est une erreur de compilation (`satisfies AgentCatalog`),
 * un paramètre oublié aussi, et un catalogue lu avant d'être chargé lève.
 */
import type FrenchAgent from './interface-catalogs/catalog-agent-fr';
import type { InterfaceLanguage } from './interface-language';

export type AgentCatalogKey = keyof typeof FrenchAgent;

export type AgentCatalog = Readonly<Record<AgentCatalogKey, string>>;

type French = typeof FrenchAgent;

type Placeholders<S extends string> = S extends `${string}{${infer Name}}${infer Rest}` ? Name | Placeholders<Rest> : never;

type HasParams<K extends AgentCatalogKey> = [Placeholders<French[K]>] extends [never] ? false : true;

type TranslateArgs<K extends AgentCatalogKey> =
  HasParams<K> extends true ? [params: Readonly<Record<Placeholders<French[K]>, string>>] : [];

/** Les libellés sans paramètre : ceux qu'une table peut nommer. */
export type PlainAgentKey = { [K in AgentCatalogKey]: HasParams<K> extends true ? never : K }[AgentCatalogKey];

type CatalogModule = { readonly default: AgentCatalog };

const LOADERS: Readonly<Record<InterfaceLanguage, () => Promise<CatalogModule>>> = {
  fr: () => import('./interface-catalogs/catalog-agent-fr'),
  en: () => import('./interface-catalogs/catalog-agent-en'),
  es: () => import('./interface-catalogs/catalog-agent-es'),
  pt: () => import('./interface-catalogs/catalog-agent-pt'),
  de: () => import('./interface-catalogs/catalog-agent-de'),
  it: () => import('./interface-catalogs/catalog-agent-it'),
  ar: () => import('./interface-catalogs/catalog-agent-ar'),
};

const loaded = new Map<InterfaceLanguage, AgentCatalog>();
const inFlight = new Map<InterfaceLanguage, Promise<AgentCatalog>>();

export const isAgentCatalogLoaded = (language: InterfaceLanguage): boolean => loaded.has(language);

export function loadAgentCatalog(language: InterfaceLanguage): Promise<AgentCatalog> {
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

export function translateAgent<K extends AgentCatalogKey>(language: InterfaceLanguage, key: K, ...args: TranslateArgs<K>): string {
  const catalog = loaded.get(language);
  if (catalog === undefined) {
    throw new Error(`Catalogue « Agent Meeshy » « ${language} » lu avant d'être chargé (loadAgentCatalog).`);
  }
  const params = args[0] as Readonly<Record<string, string>> | undefined;
  return params === undefined ? catalog[key] : catalog[key].replace(PLACEHOLDER, (whole, name: string) => params[name] ?? whole);
}

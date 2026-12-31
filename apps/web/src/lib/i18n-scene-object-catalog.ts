/**
 * LE CATALOGUE DES OBJETS POSÉS SUR LA SCÈNE (#26804, #26805, #26806) — les
 * libellés `sceneObject.*` des liens, des mentions et des publications du
 * studio, dans les sept langues. Même mécanique que la feuille d'envoi
 * (`i18n-send-sheet-catalog.ts`) : un `import()` par langue, chargé à
 * l'ouverture du studio, jamais au démarrage. `sceneObjectWords` rend `null`
 * tant que rien n'est chargé : la porte paraît avec son nom, jamais sans.
 */
import type FrenchSceneObjects from './interface-catalogs/catalog-scene-object-fr';
import type { InterfaceLanguage } from './interface-language';

export type SceneObjectCatalogKey = keyof typeof FrenchSceneObjects;

export type SceneObjectCatalog = Readonly<Record<SceneObjectCatalogKey, string>>;

const LOADERS: Readonly<Record<InterfaceLanguage, () => Promise<{ readonly default: SceneObjectCatalog }>>> = {
  fr: () => import('./interface-catalogs/catalog-scene-object-fr'),
  en: () => import('./interface-catalogs/catalog-scene-object-en'),
  es: () => import('./interface-catalogs/catalog-scene-object-es'),
  pt: () => import('./interface-catalogs/catalog-scene-object-pt'),
  de: () => import('./interface-catalogs/catalog-scene-object-de'),
  it: () => import('./interface-catalogs/catalog-scene-object-it'),
  ar: () => import('./interface-catalogs/catalog-scene-object-ar'),
};

const loaded = new Map<InterfaceLanguage, SceneObjectCatalog>();

export async function loadSceneObjectCatalog(language: InterfaceLanguage): Promise<SceneObjectCatalog> {
  const ready = loaded.get(language);
  if (ready !== undefined) return ready;
  const { default: catalog } = await LOADERS[language]();
  loaded.set(language, catalog);
  return catalog;
}

/** Les mots de cette langue, sinon ceux d'une langue déjà chargée. */
export const sceneObjectWords = (language: InterfaceLanguage): SceneObjectCatalog | null => loaded.get(language) ?? loaded.values().next().value ?? null;

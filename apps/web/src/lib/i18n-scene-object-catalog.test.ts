import { describe, expect, test } from 'bun:test';

import { SCENE_LINK_STYLES, SCENE_MENTION_VARIANTS } from '@meeshy/shared/utils/scene-sticker-style';

import { loadSceneObjectCatalog, sceneObjectWords, type SceneObjectCatalog } from './i18n-scene-object-catalog';
import { SUPPORTED_INTERFACE_LANGUAGES } from './inline-interface-language-bootstrap.js';
import type { InterfaceLanguage } from './interface-language';

/**
 * LES MOTS DES OBJETS POSÉS SUR LA SCÈNE (#26804, #26805, #26806) — même
 * discipline que `i18n-send-sheet-catalog.test.ts` : le français est la source
 * des clés, chaque autre langue porte exactement les mêmes, traduites.
 */
const loadAll = async (): Promise<ReadonlyArray<readonly [InterfaceLanguage, SceneObjectCatalog]>> =>
  Promise.all(SUPPORTED_INTERFACE_LANGUAGES.map(async (language) => [language, await loadSceneObjectCatalog(language)] as const));

describe('le catalogue des objets posés sur la scène', () => {
  test('avant son chargement, il ne rend aucun mot : l’hôte ne montre pas la porte', () => {
    expect(sceneObjectWords('fr')).toBeNull();
  });

  test('chaque langue porte toutes les clés du français, et rien d’autre, jamais vides', async () => {
    const french = Object.keys(await loadSceneObjectCatalog('fr')).sort();
    (await loadAll()).forEach(([language, catalog]) => {
      expect({ language, keys: Object.keys(catalog).sort() }).toEqual({ language, keys: french });
      expect({ language, empty: Object.entries(catalog).filter(([key, value]) => value.trim() === '' || value === key) }).toEqual({ language, empty: [] });
    });
  });

  test('les phrases sont traduites, pas recopiées du français', async () => {
    const french = await loadSceneObjectCatalog('fr');
    (await loadAll())
      .filter(([language]) => language !== 'fr')
      .forEach(([language, catalog]) =>
        (['sceneObject.link.action', 'sceneObject.link.refused', 'sceneObject.mention.search', 'sceneObject.publication.refused', 'sceneObject.restyle'] as const).forEach((key) =>
          expect({ language, key, copied: catalog[key] === french[key] }).toEqual({ language, key, copied: false }),
        ),
      );
  });

  test('chaque forme de lien et chaque variante de mention de la loi partagée a un nom', async () => {
    const french = Object.keys(await loadSceneObjectCatalog('fr'));
    SCENE_LINK_STYLES.forEach((style) => expect(french).toContain(`sceneObject.form.${style}`));
    SCENE_MENTION_VARIANTS.forEach(({ id }) => expect(french).toContain(`sceneObject.form.mention.${id}`));
  });
});

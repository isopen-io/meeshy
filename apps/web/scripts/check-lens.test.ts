import { describe, expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

/**
 * LA BANDE ÉPINGLÉE SE COMPTE PAR TUILE, PAS PAR LIEN (#26856).
 *
 * `check-lens.mjs` parcourt la bande au clavier tuile par tuile : le nombre
 * d'arrêts de `Tab` est celui du comptage `tuilesDeLaBande`, et chaque arrêt
 * doit porter `data-story-author`. Le comptage lisait
 * `[data-rail="pinned"] a[data-story-author]` — il oubliait donc toute tuile
 * rendue par un bouton, dont la tuile humeur-seule (#6182, `StoryTile` :
 * `<button>` quand `stories.length === 0`, fixture Nour Haddad). La chaîne
 * s'arrêtait alors une tuile trop tôt et le `Tab` de sortie retombait encore
 * dans la bande.
 *
 * Sur `dev` seul (liens uniquement), l'ancien et le nouveau sélecteur
 * comptent pareil : c'est le SEUL cas qui distingue les deux, et il ne se
 * produit que sur un build fusionnant la tuile bouton. Ce témoin garde donc
 * la forme du sélecteur — générique, ni `a` ni `button` — et, sans
 * assertion retirée, la boucle et la sortie qui la consomment.
 */

const gatePath = fileURLToPath(new URL('./check-lens.mjs', import.meta.url));

const readGate = async () => readFile(gatePath, 'utf8');

describe('la garde clavier de la bande épinglée compte toutes les tuiles (#26856)', () => {
  test('le comptage ne qualifie pas la tuile par son élément : liens ET boutons', async () => {
    const source = await readGate();

    expect(source).toContain(
      "const tuilesDeLaBande = await kbdPage.evaluate(() => document.querySelectorAll('[data-rail=\"pinned\"] [data-story-author]').length);",
    );
    // Ni l'ancienne forme (liens seuls), ni une simple permutation vers les
    // boutons seuls : la tuile humeur-seule et les tuiles stories passent
    // toutes deux par `data-story-author`, quel que soit l'élément.
    expect(source).not.toContain('[data-rail="pinned"] a[data-story-author]');
    expect(source).not.toContain('[data-rail="pinned"] button[data-story-author]');
  });

  test('la boucle de Tab parcourt exactement le compte, une tuile par arrêt', async () => {
    const source = await readGate();

    expect(source).toContain('for (let rang = 1; rang <= tuilesDeLaBande; rang += 1) {');
    expect(source).toContain('apres.dansBande && apres.storyAuthor !== null');
  });

  test('le Tab qui suit la dernière tuile quitte l’en-tête, sans doublon de story', async () => {
    const source = await readGate();

    expect(source).toContain('!sortie.dansBande && !sortie.dansEnTete');
    expect(source).toContain('sortie.storyAuthor === null');
  });
});

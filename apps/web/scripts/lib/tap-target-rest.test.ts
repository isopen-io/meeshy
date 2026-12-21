import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, test } from 'bun:test';

import { classerCopieDuRepos, classerGarde, mesuresDeCible, resumeGardes, sansCommentaires } from './tap-target-rest.mjs';

/**
 * LA LOI DU REPOS SE GARDE PAR UNE DÉRIVATION, PAS PAR UNE LISTE (#24609).
 *
 * La raison d'être est dans le doc-comment de `tap-target-rest.mjs` : vingt-huit
 * fichiers mesuraient une cible de 44 sans attendre qu'elle se pose, et dix-huit
 * attendaient « que ça ne bouge plus » avec sept prédicats distincts. Ce fichier
 * garde les deux moitiés — celle qui est SOLDÉE, et celle qui ne l'est pas encore.
 */

const racine = new URL('..', import.meta.url).pathname.replace(/\/$/, '');

const gardes = (() => {
  const trouves: string[] = [];
  const descendre = (dossier: string) => {
    for (const entree of readdirSync(dossier)) {
      const chemin = join(dossier, entree);
      if (statSync(chemin).isDirectory()) descendre(chemin);
      else if (chemin.endsWith('.mjs')) trouves.push(chemin);
    }
  };
  descendre(racine);
  return trouves
    .filter((chemin) => !chemin.endsWith('lib/reach-at-rest.mjs') && !chemin.endsWith('lib/tap-target-rest.mjs'))
    .map((chemin) => ({ chemin: chemin.slice(racine.length + 1), source: readFileSync(chemin, 'utf8') }));
})();

describe('la dérivation elle-même, sur des sources tenues à la main', () => {
  test('une comparaison de géométrie au plancher de 44 est une mesure de cible', () => {
    expect(mesuresDeCible('check(box.height >= 44, "assez haut");')).toHaveLength(1);
    expect(mesuresDeCible('const w = box.width;')).toHaveLength(0);
    expect(mesuresDeCible('const TAP_FLOOR = 44;')).toHaveLength(0);
  });

  test("UNE PROSE QUI CITE `auRepos` N'ATTEND RIEN — les commentaires partent avant le balayage", () => {
    const source = '/* la mise au repos (auRepos) viendra plus tard */\ncheck(box.height >= 44, "x");';
    expect(classerGarde({ chemin: 'faux.mjs', source }).verdict).toBe('MESURE SANS ATTENDRE');
  });

  test("…et c'est un défaut mesuré, pas une précaution : le premier balayage de ce lot a blanchi `check-phone-frame` parce que sa DÉCLARATION nomme `auRepos`", () => {
    expect(sansCommentaires('/* auRepos */ const a = 1;').includes('auRepos')).toBe(false);
    expect(sansCommentaires('await auRepos(page); // posé').includes('auRepos')).toBe(true);
  });

  test("un appel d'attente rend le garde conforme, où qu'il soit dans le fichier", () => {
    const source = 'await auRepos(page);\ncheck(box.height >= 44, "x");';
    expect(classerGarde({ chemin: 'vrai.mjs', source }).verdict).toBe('attend le repos');
  });

  test("une raison ÉCRITE vaut l'attente — c'est la seule chose qu'un balayage ne devine pas", () => {
    const source = '/* repos : document prérendu, rien n\'anime. */\ncheck(box.height >= 44, "x");';
    expect(classerGarde({ chemin: 'declare.mjs', source }).verdict).toBe('déclare sa raison');
  });

  test('le message nomme le fichier et ses lignes, et rien de plus', () => {
    const faute = classerGarde({ chemin: 'g.mjs', source: '\ncheck(box.height >= 44, "x");' });
    expect(resumeGardes([faute])).toEqual(['g.mjs:2']);
    expect(resumeGardes([{ chemin: 'ok.mjs', mesures: 1, verdict: 'attend le repos' }])).toEqual([]);
  });
});

describe('AUCUN GARDE DU DÉPÔT NE MESURE UNE CIBLE DE 44 PENDANT QU’ELLE PEUT BOUGER', () => {
  const verdicts = gardes.map(classerGarde);

  test('le balayage voit bien un corpus substantiel — sinon ce témoin est vert pour rien', () => {
    expect(gardes.length).toBeGreaterThan(80);
    expect(verdicts.filter((v) => (v.mesures ?? 0) > 0).length).toBeGreaterThanOrEqual(30);
  });

  test('chaque mesure attend le repos, ou dit par écrit pourquoi elle n’en a pas besoin', () => {
    expect(resumeGardes(verdicts)).toEqual([]);
  });
});

/**
 * LE CLIQUET DE LA SECONDE MOITIÉ — elle n'est PAS soldée, et ce compte le dit.
 *
 * Treize fichiers interrogent encore `getAnimations()` pour leur propre compte. Toutes
 * ces interrogations ne sont pas la loi du repos : attendre qu'un ÉCRAN ait fini de
 * permuter (`[data-leaving]` disparu), ou affirmer d'une plaque précise qu'elle a fini,
 * sont d'autres questions. Les démêler demande de lire treize gardes et de rejouer
 * treize navigateurs : c'est une issue, pas une ligne de ce fichier.
 *
 * Le plafond ci-dessous ne prétend donc pas qu'elles sont fautives — il interdit la
 * QUATORZIÈME, qui, elle, serait écrite après que la loi a un site unique.
 */
describe('une copie locale de la loi du repos ne se rajoute plus', () => {
  const copies = gardes.map(classerCopieDuRepos).filter((v) => v.verdict === 'COPIE LOCALE DE LA LOI DU REPOS');

  test('treize héritées, mesurées le 2026-12-19 — et pas une de plus', () => {
    expect(copies.map((c) => c.chemin).sort()).toEqual([
      'check-calls-captions.mjs',
      'check-calls-controls.mjs',
      'check-calls-during.mjs',
      'check-calls-effects.mjs',
      'check-calls-join.mjs',
      'check-calls-screen.mjs',
      'check-feed-scenes.mjs',
      'check-links.mjs',
      'check-profile.mjs',
      'check-reels.mjs',
      'check-story-scene.mjs',
      'lib/check-media-transport.mjs',
      'lib/check-video-fullscreen.mjs',
    ]);
  });
});

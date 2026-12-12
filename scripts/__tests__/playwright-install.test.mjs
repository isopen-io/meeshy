/**
 * AUCUNE ÉTAPE DE CI NE LAISSE APT DÉCIDER SI UN NAVIGATEUR ARRIVE (#23498).
 *
 * LE DÉFAUT QUE CE CLIQUET BORNE
 *
 * `npx playwright install --with-deps chromium` lance `apt-get update` à
 * l'intérieur de la CLI Playwright, AVANT de télécharger le navigateur. Le
 * 2026-12-12, un 403 de `packages.microsoft.com` — un dépôt tiers de l'image du
 * runner, dont aucune garde n'installe rien — a donc empêché Chromium
 * d'arriver, et les 16 gardes de la tranche 2 ont toutes rougi sur « Executable
 * doesn't exist » : ZÉRO invariant mesuré, 16 verdicts de garde rendus.
 *
 * POURQUOI LE CLIQUET D'#23474 NE POUVAIT PAS LE VOIR
 *
 * Son jumeau (`apt-install.test.mjs`) cherche `/apt-get…(install|update)/` dans
 * les workflows. **La ligne fautive ne contient pas la chaîne `apt-get`** :
 * `--with-deps` est de l'apt sous un autre nom.
 *
 * > **Un garde de FORME ne garde que les formes qu'il connaît.** C'est la leçon
 * > du cycle 256, rencontrée ici par l'autre bout — là-bas le garde refusait du
 * > code juste, ici il laissait passer du code fautif. Même cause : un garde
 * > écrit sur une forme plutôt que sur la propriété. Celui-ci juge donc la
 * > PROPRIÉTÉ — « cette étape laisse-t-elle apt décider du verdict ? » — et il
 * > nomme les deux formes connues de l'apt déguisé, en disant que la liste se
 * > remesure (leçon 261).
 *
 * LES DEUX INVARIANTS
 *
 *   1. aucun workflow n'appelle `playwright install --with-deps` ni
 *      `playwright install-deps` en direct : les deux passent par
 *      `scripts/ci/playwright-install.sh`, qui rend les dépendances système
 *      ADVISORY et le LANCEMENT décisif ;
 *   2. toute garde du job `web-navigateur` exige que l'étape d'installation ait
 *      RÉUSSI. Sans cette précondition, une garde qui ne peut pas lancer son
 *      navigateur rend quand même un verdict de garde — elle se présente comme
 *      un invariant cassé alors qu'elle n'a rien mesuré. **Un garde qui ne peut
 *      pas mesurer doit SAUTER, pas rougir.**
 */

import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const RACINE = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const WORKFLOWS = join(RACINE, '.github', 'workflows');
const SITE_UNIQUE = 'scripts/ci/playwright-install.sh';

/**
 * Les formes d'« apt sous un autre nom » connues de la CLI Playwright. Cette
 * liste se REMESURE à chaque montée de Playwright : elle porte la seconde
 * affirmation que personne ne vérifie — « ce sont LES formes qui existent »
 * (leçon 261).
 */
const APT_DEGUISE = [
  { motif: /playwright\s+install\b[^#\n]*--with-deps/, quoi: 'playwright install --with-deps' },
  { motif: /playwright\s+install-deps\b/, quoi: 'playwright install-deps' },
];

const lignesDesWorkflows = () =>
  readdirSync(WORKFLOWS)
    .filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'))
    .flatMap((nom) =>
      readFileSync(join(WORKFLOWS, nom), 'utf8')
        .split('\n')
        .map((texte, index) => ({ nom, ligne: index + 1, texte })),
    );

test('aucun workflow ne fait installer les navigateurs par apt en dehors du site unique', () => {
  const fautifs = lignesDesWorkflows()
    .filter(({ texte }) => !texte.trim().startsWith('#'))
    .flatMap(({ nom, ligne, texte }) =>
      APT_DEGUISE.filter(({ motif }) => motif.test(texte)).map(
        ({ quoi }) => `${nom}:${ligne} ${quoi} — ${texte.trim()}`,
      ),
    );
  assert.deepEqual(
    fautifs,
    [],
    `apt déguisé dans un workflow : passer par ${SITE_UNIQUE} (#23498).\n` +
      `Ces formes lancent apt-get AVANT le téléchargement, donc un 403 d'un dépôt tiers\n` +
      `empêche le navigateur d'arriver et fait rendre un verdict de garde à des gardes\n` +
      `qui n'ont rien mesuré.\n${fautifs.join('\n')}`,
  );
});

test('le site unique est bien celui que les workflows appellent', () => {
  const appels = lignesDesWorkflows().filter(
    ({ texte }) => texte.includes(SITE_UNIQUE) && !texte.trim().startsWith('#'),
  );
  assert.ok(
    appels.length > 0,
    `aucun workflow n'appelle ${SITE_UNIQUE} : le site unique serait là, vert, et sans appelant (#23474).`,
  );
});

test('les trois étages du site unique sont dans le bon ordre, et seul le premier est advisory', () => {
  // Le doc-comment du script NOMME les trois étages avant de les écrire : juger
  // le texte entier ferait trouver l'étage 1 dans sa propre explication. Ce
  // témoin lit donc le CODE, pas la prose — et c'est ainsi qu'il a rougi la
  // première fois.
  const script = readFileSync(join(RACINE, SITE_UNIQUE), 'utf8')
    .split('\n')
    .filter((ligne) => !ligne.trimStart().startsWith('#'))
    .join('\n');
  const posDeps = script.indexOf('playwright install-deps');
  const posBinaire = script.indexOf('npx playwright install "$@"');
  const posLancement = script.indexOf('.launch(');
  assert.ok(posDeps > 0 && posBinaire > posDeps, 'les dépendances système passent AVANT le binaire');
  assert.ok(posLancement > posBinaire, 'le LANCEMENT est le dernier étage — c’est lui qui tranche');
  assert.match(
    script.slice(posDeps, posBinaire),
    /::warning::/,
    'l’échec des dépendances système est DIT sans être propagé : c’est le seul étage advisory',
  );
  assert.match(
    script.slice(posBinaire, posBinaire + 200),
    /::error::/,
    'l’échec du téléchargement du binaire est un vrai échec',
  );
});

test('toute garde du job web-navigateur exige que les navigateurs soient là', () => {
  const ci = readFileSync(join(WORKFLOWS, 'ci.yml'), 'utf8').split('\n');
  const debut = ci.findIndex((l) => l === '  web-navigateur:');
  assert.ok(debut > 0, 'le job web-navigateur est introuvable dans ci.yml');
  const suite = ci.slice(debut + 1).findIndex((l) => /^  [a-z0-9_-]+:$/.test(l));
  const fin = suite === -1 ? ci.length : debut + 1 + suite;

  const sansPrecondition = [];
  for (let i = debut; i < fin; i += 1) {
    if (!/^\s+- name: Gate/.test(ci[i])) continue;
    const condition = ci[i + 1] ?? '';
    if (!condition.includes("steps.navigateurs.outcome == 'success'")) {
      sansPrecondition.push(`ci.yml:${i + 1} ${ci[i].trim()}`);
    }
  }
  assert.deepEqual(
    sansPrecondition,
    [],
    "une garde du job web-navigateur ne vérifie pas `steps.navigateurs.outcome == 'success'` (#23498).\n" +
      'Sans cette précondition, elle rougit SANS navigateur et rend un verdict de garde sur un\n' +
      `invariant qu'elle n'a pas mesuré. Un garde qui ne peut pas mesurer doit SAUTER.\n${sansPrecondition.join('\n')}`,
  );
});

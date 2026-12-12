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
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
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
  const posDeps = script.indexOf('install-deps "$@"');
  const posBinaire = script.indexOf('}" install "$@"');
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

/**
 * LES WORKFLOWS SE PARSENT (#23498, second lot).
 *
 * Ce témoin a l'air superflu — il ne dit rien du produit — et il existe parce
 * qu'il manquait. En passant les appels en chemin absolu, j'ai écrit
 *
 *     run: "$GITHUB_WORKSPACE/scripts/ci/playwright-install.sh" chromium
 *
 * qui n'est PAS du YAML valide : un scalaire entre guillemets ne peut pas être
 * suivi de texte. Les quatre autres témoins de ce fichier sont restés VERTS —
 * ils comparent des chaînes, et les chaînes étaient justes. **Un workflow qui ne
 * se parse pas ne fait tourner AUCUN job**, donc ce défaut-là n'aurait pas été
 * attrapé par la CI : il l'aurait supprimée.
 *
 * > **Un témoin qui lit un fichier de configuration par recherche de texte
 * > atteste de son CONTENU sans rien dire de sa VALIDITÉ.** C'est la même
 * > famille que la leçon du cycle 257 — un garde écrit sur une forme, pas sur la
 * > propriété — appliquée au garde lui-même : il vérifiait ce qui est écrit dans
 * > le workflow en supposant qu'il y ait un workflow.
 */
test('chaque workflow du dépôt est du YAML valide', async () => {
  const { load } = await import('js-yaml').catch(() => ({ load: null }));
  const fichiers = readdirSync(WORKFLOWS).filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'));
  assert.ok(fichiers.length > 0, 'aucun workflow trouvé');
  if (load === null) {
    // `js-yaml` n'est pas une dépendance de la racine : plutôt que de sauter en
    // silence — une suite sautée est VERTE (#21126) —, on contrôle au moins que
    // les lignes `run:` à scalaire quoté ne portent pas de queue, la forme
    // exacte du défaut mesuré.
    const fautifs = lignesDesWorkflows()
      .filter(({ texte }) => /^\s*run:\s*"[^"]*"\s*\S/.test(texte))
      .map(({ nom, ligne, texte }) => `${nom}:${ligne} ${texte.trim()}`);
    assert.deepEqual(
      fautifs,
      [],
      `scalaire quoté suivi de texte dans un \`run:\` — ce n'est pas du YAML valide, et un
` +
        `workflow qui ne se parse pas ne fait tourner AUCUN job. Employer un scalaire de bloc
` +
        `(\`run: |\`).
${fautifs.join('\n')}`,
    );
    return;
  }
  for (const nom of fichiers) {
    assert.doesNotThrow(
      () => load(readFileSync(join(WORKFLOWS, nom), 'utf8')),
      `${nom} n'est pas du YAML valide — aucun job de ce fichier ne tournerait.`,
    );
  }
});

/**
 * LE SITE UNIQUE EST APPELÉ PAR UN CHEMIN ABSOLU (#23498, second lot).
 *
 * La première écriture de ce lot appelait `scripts/ci/playwright-install.sh`
 * en RELATIF. Le job `glory-frames` pose
 * `defaults.run.working-directory: docs/product/cadres-de-gloire/generateur` :
 * le chemin y désigne un fichier qui n'existe pas, et l'étape serait morte sur
 * « No such file or directory ».
 *
 * > **Un chemin relatif dans un workflow dépend d'un réglage qui ne se lit pas
 * > à l'endroit de l'appel.** `defaults.run.working-directory` vit au niveau du
 * > JOB, parfois cent lignes plus haut ; l'étape, elle, a l'air correcte. Ce
 * > témoin remplace la relecture par une propriété.
 */
test('chaque appel du site unique passe par un chemin absolu', () => {
  const relatifs = lignesDesWorkflows()
    .filter(({ texte }) => !texte.trim().startsWith('#'))
    .filter(({ texte }) => texte.includes(SITE_UNIQUE) && !texte.includes('$GITHUB_WORKSPACE'))
    .map(({ nom, ligne, texte }) => `${nom}:${ligne} ${texte.trim()}`);
  assert.deepEqual(
    relatifs,
    [],
    `appel du site unique par un chemin RELATIF (#23498) : préfixer par "$GITHUB_WORKSPACE/".
` +
      `Un job qui pose defaults.run.working-directory ferait pointer ce chemin ailleurs.
${relatifs.join('\n')}`,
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

/**
 * L'ÉTAGE 3 LANCE LE NAVIGATEUR DEPUIS LE PAQUET QUE LE DÉPÔT DÉCLARE.
 *
 * La racine déclare `@playwright/test` (épinglé, #19480) ; `playwright` n'en est
 * qu'une dépendance, que l'installation ISOLÉE de bun ne remonte pas à la racine.
 * `require('playwright')` y rendait donc « Cannot find module », et les quatre
 * tranches de `web-navigateur` ont rougi sur un navigateur bien téléchargé.
 * Un répertoire qui épingle `playwright` lui-même (le générateur des cadres de
 * gloire, Chromium de ses cibles) garde SA version : elle passe en premier.
 */
const sonde = (paquets) => {
  const dossier = mkdtempSync(join(tmpdir(), 'playwright-sonde-'));
  for (const [nom, version] of Object.entries(paquets)) {
    const racine = join(dossier, 'node_modules', ...nom.split('/'));
    mkdirSync(racine, { recursive: true });
    writeFileSync(join(racine, 'package.json'), JSON.stringify({ name: nom, version, main: 'index.js' }));
    writeFileSync(
      join(racine, 'index.js'),
      `module.exports = { factice: { launch: async () => ({ version: () => '${version}', close: async () => {} }) } };`,
    );
  }
  const env = { ...process.env, PLAYWRIGHT_CLI: 'true' };
  delete env.NODE_PATH;
  return spawnSync('bash', [join(RACINE, SITE_UNIQUE), 'factice'], { cwd: dossier, env, encoding: 'utf8' });
};

test("à la racine, seul @playwright/test est résolvable : le lancement passe par lui", () => {
  const r = sonde({ '@playwright/test': '1.65.1' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /navigateur joignable : factice 1\.65\.1/);
});

test('un répertoire qui épingle playwright lance SA version, pas celle de @playwright/test', () => {
  const r = sonde({ playwright: '1.56.1', '@playwright/test': '1.65.1' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /navigateur joignable : factice 1\.56\.1/);
});

test('sans aucun des deux paquets, le site le dit et rend 1', () => {
  const r = sonde({});
  assert.equal(r.status, 1);
  assert.match(r.stdout, /ne DÉMARRE pas/);
});

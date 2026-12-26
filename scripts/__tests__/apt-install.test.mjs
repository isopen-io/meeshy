/**
 * LE SITE UNIQUE D'INSTALLATION APT (#23474) — ce qu'il garde.
 *
 * Le 2026-12-12, `dev` est rouge sans qu'un témoin ait été joué : un
 * `403 Forbidden` de `packages.microsoft.com` — une source de l'image du
 * runner dont la passerelle n'installe rien — faisait sortir `apt-get update`
 * en 1, et la boucle de reprise rejouait trois fois le même refus permanent.
 *
 * Ces témoins jugent la PROPRIÉTÉ, pas la trace : le rafraîchissement des
 * listes n'est plus un verdict, l'`install` l'est, et les options de tête
 * vont à l'install et à lui seul. Le script est joué POUR DE VRAI, avec un
 * `sudo`, un `apt-get`, un `dpkg` et un `sleep` de sonde en tête de `PATH` —
 * aucun double de bash, aucune relecture du texte du script.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'ci', 'apt-install.sh');

const executable = (path, body) => {
  writeFileSync(path, body);
  chmodSync(path, 0o755);
};

/**
 * Un bac à sable où `sudo`, `apt-get`, `dpkg` et `sleep` sont des sondes.
 * `sudo` exécute ce qu'on lui donne (le script en a besoin pour atteindre la
 * sonde), `sleep` ne dort pas — sans quoi le témoin du verdict rouge
 * attendrait les vingt secondes de la boucle de reprise.
 */
const sandbox = ({ updateExit = 0, installFailuresBeforeSuccess = 0 } = {}) => {
  const root = mkdtempSync(join(tmpdir(), 'apt-install-'));
  const bin = join(root, 'bin');
  mkdirSync(bin);
  const journal = join(root, 'journal');
  writeFileSync(journal, '');
  const miroirs = join(root, 'apt-mirrors.txt');
  writeFileSync(miroirs, 'http://premier/ubuntu/\tpriority:1\nhttps://deuxieme/ubuntu/\tpriority:2\n');

  executable(join(bin, 'sudo'), '#!/bin/sh\nexec "$@"\n');
  executable(join(bin, 'sleep'), '#!/bin/sh\nexit 0\n');
  executable(join(bin, 'dpkg'), `#!/bin/sh\nprintf 'dpkg %s\\n' "$*" >> ${JSON.stringify(journal)}\nexit 0\n`);
  executable(
    join(bin, 'apt-get'),
    [
      '#!/bin/sh',
      `printf 'apt-get %s\\n' "$*" >> ${JSON.stringify(journal)}`,
      'for arg in "$@"; do',
      '  [ "$arg" = update ] && exit ' + String(updateExit),
      '  if [ "$arg" = install ]; then',
      `    faits=$(grep -c ' install ' ${JSON.stringify(journal)})`,
      `    [ "$faits" -le ${installFailuresBeforeSuccess} ] && exit 100`,
      '    exit 0',
      '  fi',
      'done',
      'exit 0',
      '',
    ].join('\n'),
  );

  return {
    journal,
    run: (...args) =>
      spawnSync('bash', [SCRIPT, ...args], {
        encoding: 'utf8',
        env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, APT_MIRROR_LIST: miroirs },
      }),
    miroirs: () => readFileSync(miroirs, 'utf8').match(/premier|deuxieme/g),
    lignes: () => readFileSync(journal, 'utf8').trim().split('\n').filter(Boolean),
  };
};

const appels = (lignes, verbe) => lignes.filter((l) => l.startsWith('apt-get ') && l.includes(` ${verbe} `));

test("un apt-get update qui refuse ne décide pas du sort de l'étape", () => {
  const bac = sandbox({ updateExit: 1 });
  const { status, stdout } = bac.run('--no-install-recommends', 'ffmpeg', 'redis-server');

  assert.equal(status, 0, "un refus du rafraîchissement ne doit plus rendre l'étape rouge");
  assert.equal(appels(bac.lignes(), 'install').length, 1, "l'install est tenté malgré le refus, et une seule fois puisqu'il réussit");
  assert.match(stdout, /::warning::/, 'le refus est DIT, pour qu’un archive réellement cassé reste diagnosticable');
});

test("un apt-get install qui échoue est le verdict, après trois tentatives", () => {
  const bac = sandbox({ installFailuresBeforeSuccess: 99 });
  const { status, stdout } = bac.run('ffmpeg');
  const lignes = bac.lignes();

  assert.equal(status, 1);
  assert.equal(appels(lignes, 'install').length, 3, 'trois tentatives, pas plus');
  assert.equal(lignes.filter((l) => l.startsWith('dpkg ')).length, 2, 'un dpkg interrompu est réparé entre deux tentatives (#21126)');
  assert.match(stdout, /::error::/, 'les annotations partent sur stdout, le flux où GitHub lit les commandes de workflow');
});

test("un install qui ne réussit qu'à la deuxième tentative rend quand même l'étape verte", () => {
  const bac = sandbox({ updateExit: 1, installFailuresBeforeSuccess: 1 });
  const { status } = bac.run('ffmpeg');

  assert.equal(status, 0);
  assert.equal(appels(bac.lignes(), 'install').length, 2);
});

test('une tentative ratée passe au miroir suivant, et le dernier reste toujours', () => {
  const jamais = sandbox();
  jamais.run('ffmpeg');
  assert.deepEqual(jamais.miroirs(), ['premier', 'deuxieme'], 'une install qui réussit ne touche à rien');

  const uneFois = sandbox({ installFailuresBeforeSuccess: 1 });
  assert.equal(uneFois.run('ffmpeg').status, 0);
  assert.deepEqual(uneFois.miroirs(), ['deuxieme']);

  const toujours = sandbox({ installFailuresBeforeSuccess: 99 });
  toujours.run('ffmpeg');
  assert.deepEqual(toujours.miroirs(), ['deuxieme']);
});

test("les options de tête vont à l'install, jamais au rafraîchissement, et ne sont pas prises pour des paquets", () => {
  const bac = sandbox();
  const { status } = bac.run('--no-install-recommends', 'ffmpeg', 'libavif-bin');
  const lignes = bac.lignes();

  assert.equal(status, 0);
  const [install] = appels(lignes, 'install');
  assert.match(install, /--no-install-recommends/);
  assert.match(install, /ffmpeg libavif-bin$/, 'les paquets ferment la ligne, dans leur ordre');
  for (const update of appels(lignes, 'update')) {
    assert.doesNotMatch(update, /--no-install-recommends/);
    assert.doesNotMatch(update, /ffmpeg/);
  }
});

test("une étape traducteur n'hérite d'aucune option qu'elle n'a pas demandée", () => {
  const bac = sandbox();
  bac.run('ffmpeg', 'pkg-config');
  const [install] = appels(bac.lignes(), 'install');

  assert.doesNotMatch(
    install,
    /--no-install-recommends/,
    "le script ne CHOISIT pas le jeu d'options : imposer un défaut aurait changé en silence ce que les quatre étapes traducteur installent",
  );
});

test("aucun paquet nommé : le script refuse plutôt que d'installer le vide", () => {
  const bac = sandbox();
  const { status, stdout } = bac.run('--no-install-recommends');

  assert.equal(status, 2);
  assert.match(stdout, /au moins un nom de paquet/);
  assert.deepEqual(bac.lignes(), [], 'rien n’est tenté');
});

/**
 * LE CLIQUET (#23474) — la propriété ne tient que si les ÉTAPES passent par
 * ici.
 *
 * **IL A UN JUMEAU, ET ILS SE SONT CONTREDITS** (#23490). Celui-ci INTERDIT
 * qu'un workflow appelle `apt-get` en direct ;
 * `packages/shared/__tests__/ci/redis-server-installed-where-the-gateway-suite-runs.test.ts`
 * EXIGE que `redis-server` figure sur la ligne qui l'installe — et il cherchait
 * cette ligne par le verbe `apt-get … install`. Déplacer la ligne vers le site
 * unique a donc rendu `Tests · shared` rouge sur une propriété parfaitement
 * intacte. Le jumeau juge désormais la PROPRIÉTÉ et reconnaît les deux formes.
 * Toute évolution de la forme d'appel touche les DEUX. Une boucle `apt-get update && apt-get install` réécrite dans un
 * workflow rendrait au prochain 403 d'un dépôt tiers le rouge que ce lot
 * vient de fermer, et rien ne le dirait : le site unique serait toujours là,
 * toujours vert, et sans appelant.
 */
test('aucun workflow n’installe par apt en dehors du site unique', () => {
  const racine = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const workflows = join(racine, '.github', 'workflows');
  const fautifs = [];
  for (const nom of readdirSync(workflows).filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'))) {
    readFileSync(join(workflows, nom), 'utf8')
      .split('\n')
      .forEach((ligne, index) => {
        if (/apt-get[^#\n]*\b(install|update)\b/.test(ligne) && !ligne.trim().startsWith('#')) {
          fautifs.push(`${nom}:${index + 1} ${ligne.trim()}`);
        }
      });
  }
  assert.deepEqual(
    fautifs,
    [],
    `apt-get appelé en direct dans un workflow : passer par scripts/ci/apt-install.sh (#23474).\n${fautifs.join('\n')}`,
  );
});

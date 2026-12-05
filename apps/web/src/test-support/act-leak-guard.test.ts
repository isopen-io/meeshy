import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, test } from 'bun:test';

/**
 * LA GARDE DES `act()` ABANDONNÉS, PROUVÉE PAR SA REPRODUCTION (#9509, #21472).
 *
 * Trois fichiers, joués dans un `bun test` à part : un témoin qui dépasse son
 * délai DANS un `act`, un autre dont le corps abandonné rouvre des `act()`
 * pendant le fichier suivant, puis un fichier INNOCENT de témoins React
 * ordinaires. Ils portent l'extension `.fixture` : la suite ne les ramasse pas,
 * seul ce témoin les nomme.
 *
 * Le même trio est joué deux fois. Depuis le dossier des fixtures, où aucun
 * `bunfig.toml` ne précharge la garde : l'innocent tombe en entier — c'est la
 * cascade du 2026-10-06 (#9481), et la preuve que la reproduction reproduit.
 * Depuis la racine de l'application : les coupables tombent sous leur nom, avec
 * la ligne qui a ouvert l'`act`, et l'innocent n'est plus fauché en entier.
 *
 * CE QUE LA GARDE TIENT DÉPEND DE L'HÔTE, ET CE TÉMOIN LE MESURE (#21472).
 * Le mécanisme 1 (lever dès qu'un `act` vient d'un témoin déjà terminé) a
 * besoin que le contexte asynchrone posé par le `beforeEach` global atteigne le
 * corps du témoin. Mesuré le 2026-12-04 : il l'atteint sous bun 1.3.14 (la
 * version épinglée par la CI) et plus sous bun 1.4.4 (celle des conteneurs de
 * session). La sonde `0-propriete-du-contexte.fixture.ts` tranche, et ce
 * fichier affirme le régime correspondant — plutôt que d'échouer sur un compte
 * inexpliqué, ce qu'il a fait jusqu'ici et qui a fait conclure, à tort, que la
 * garde était cassée sur `dev`.
 *
 * Le mécanisme 2 (refermer de force toute portée `act` encore ouverte à la fin
 * du témoin) ne demande AUCUN contexte : il tient sur les deux hôtes, et c'est
 * lui qui borne l'amplification. D'où le troisième témoin, qui ne dit rien des
 * noms d'erreur et tout du DÉGÂT : un dépassement isolé ne fauche plus le
 * fichier suivant en entier.
 */
const HERE = dirname(fileURLToPath(import.meta.url));
const APP_ROOT = join(HERE, '..', '..');
const FIXTURES = join(HERE, 'act-leak-fixtures');
const TRIO = ['1-depasse-dans-un-act.fixture.tsx', '2-corps-qui-survit.fixture.ts', '3-innocent.fixture.tsx'];
const SONDE = '0-propriete-du-contexte.fixture.ts';

const run = (cwd: string, files: readonly string[]): string => {
  const done = spawnSync(process.execPath, ['test', ...files.map((name) => join(FIXTURES, name))], {
    cwd,
    encoding: 'utf8',
    timeout: 30_000,
  });
  return `${done.stdout}${done.stderr}`;
};

const runTrio = (cwd: string): string => run(cwd, TRIO);

const count = (output: string, verdict: 'pass' | 'fail'): number =>
  Number(new RegExp(`^\\s*(\\d+) ${verdict}$`, 'm').exec(output)?.[1] ?? Number.NaN);

/** Le régime de l'hôte, MESURÉ par la sonde — jamais déduit d'un numéro de version. */
const contextOwnership = (): boolean => run(APP_ROOT, [SONDE]).includes('PROPRIETE_DU_CONTEXTE=oui');

describe('un témoin dépassé ne rougit plus les fichiers suivants', () => {
  test('sans la garde, le fichier innocent tombe en entier', () => {
    const output = runTrio(FIXTURES);
    expect(count(output, 'pass')).toBe(0);
    expect(count(output, 'fail')).toBe(5);
  }, 40_000);

  test('avec la garde, chaque coupable est nommé à sa ligne, dans le régime que l’hôte permet', () => {
    const owned = contextOwnership();
    const output = runTrio(APP_ROOT);

    /* Les deux coupables sont nommés dans les DEUX régimes, à leur ligne : le
       premier par la portée refermée de force, le second par la levée du
       mécanisme 1 là où la propriété existe, par sa propre portée refermée
       sinon. */
    expect(output).toContain('ActLeftOpenError');
    expect(output).toContain(`${TRIO[0]}:`);
    expect(output).toContain(`${TRIO[1]}:`);
    expect(output.includes('overlapping act()')).toBe(false);

    if (owned) {
      expect(output).toContain('ActFromFinishedTestError');
      expect(count(output, 'pass')).toBe(3);
      expect(count(output, 'fail')).toBe(2);
      return;
    }
    /* Sans propriété du contexte, le corps abandonné du second coupable n'est
       plus arrêté à son PREMIER `act` d'après-délai mais à la fin du témoin
       innocent qui l'a hébergé : UN témoin innocent est perdu, pas trois. */
    expect(count(output, 'pass')).toBe(2);
    expect(count(output, 'fail')).toBe(3);
  }, 60_000);

  test('l’amplification est bornée : un dépassement ne fauche plus le fichier suivant en entier', () => {
    const sansGarde = runTrio(FIXTURES);
    const avecGarde = runTrio(APP_ROOT);
    /* Le trio porte 2 coupables et 3 innocents. Sans la garde, les 5 tombent.
       Avec elle, les coupables tombent et au moins deux innocents survivent —
       sur les deux régimes. C'est la seule mesure qui parle du DÉGÂT, et donc
       la seule qui dirait qu'une garde a cessé de garder. */
    expect(count(sansGarde, 'fail')).toBe(5);
    expect(count(avecGarde, 'fail')).toBeLessThanOrEqual(3);
    expect(count(avecGarde, 'pass')).toBeGreaterThanOrEqual(2);
  }, 90_000);
});

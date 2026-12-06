/**
 * #21126 — le PIÈGE ARMÉ que ce lot désamorce, et qu'il faut tenir fermé.
 *
 * Deux suites décidaient CHEZ ELLES ce qu'on fait d'un `redis-server` absent,
 * par trois lignes recopiées à l'identique :
 *
 * ```ts
 * const redisServerAvailable = spawnSync('redis-server', ['--version']).status === 0;
 * const describeIfRedis = redisServerAvailable ? describe : describe.skip;
 * ```
 *
 * Elles se sautaient donc en CI, où le binaire manquait — et **une suite
 * sautée est VERTE**. Mesuré sur le run 47342959710 : les tranches 2/3 et 3/3
 * rendaient chacune « Test Suites: 1 skipped », et la propriété de sécurité
 * qu'une des deux prouve (#21081, #16800 : la frappe n'atteint pas, depuis un
 * AUTRE nœud, un lecteur que la loi des cercles refuse) n'était gardée par
 * personne. Aucun rouge ne pouvait le dire : c'est la forme exacte d'un
 * problème qui dure.
 *
 * La décision vit désormais à UN endroit —
 * `__tests__/helpers/redis-server-suite.ts` — qui rougit sous CI. Ce cliquet
 * interdit le retour du motif privé : une suite qui refait sa propre sonde
 * reprend le droit de se taire, et personne ne le verra, puisqu'un saut ne
 * laisse aucune trace rouge.
 *
 * **Inventaire VIDE, et il doit le rester.** Il n'y a pas de saut privé
 * légitime à porter : le helper couvre les deux issues (sauter hors CI, rougir
 * sous CI), et une suite qui aurait besoin d'autre chose change le helper.
 *
 * Même famille que `presence-visibility-viewer-aware-guard.test.ts` : une garde
 * NÉGATIVE doit d'abord prouver qu'elle balaie quelque chose, sans quoi un
 * balayage qui rend `[]` reste vert pour la mauvaise raison.
 *
 * ## Pourquoi le balayage DÉPOUILLE les commentaires
 *
 * Ce fichier CITE l'idiome interdit, trois paragraphes plus haut, pour dire ce
 * qu'il interdit — et il s'est donc dénoncé lui-même au premier tour. La
 * réparation n'est pas de s'exclure du balayage (ce serait un trou : une sonde
 * RÉELLE posée ici ne serait plus vue), c'est de ne lire que ce qui
 * S'EXÉCUTE. Le dépouillement vaut partout, et un témoin le garde dans les
 * deux sens : il doit voir une sonde de code et ignorer une sonde citée.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';

const GATEWAY_SRC = join(__dirname, '..');
const HELPER = join('__tests__', 'helpers', 'redis-server-suite.ts');

const testFiles = (root: string): readonly string[] =>
  readdirSync(root).flatMap((entry) => {
    const full = join(root, entry);
    if (statSync(full).isDirectory()) return entry === 'node_modules' ? [] : testFiles(full);
    return /\.test\.ts$/.test(entry) || full.endsWith(HELPER) ? [full] : [];
  });

const FILES = testFiles(GATEWAY_SRC);

/** Une sonde de binaire : `spawnSync('redis-server', …)` ou son équivalent. */
const PROBES_REDIS_BINARY = /spawnSync\(\s*['"`]redis-server['"`]/;

/**
 * Seules les lignes qui S'EXÉCUTENT comptent. Un idiome CITÉ dans un
 * doc-comment — ce que fait ce fichier même — n'est pas une sonde.
 */
export const executableLines = (source: string): string =>
  source
    .split('\n')
    .filter((line) => !/^\s*(\/\/|\/\*|\*)/.test(line))
    .join('\n');

const probesBinary = (source: string): boolean => PROBES_REDIS_BINARY.test(executableLines(source));

const privateSkips = FILES.filter(
  (file) => !file.endsWith(HELPER) && probesBinary(readFileSync(file, 'utf8')),
).map((file) => relative(GATEWAY_SRC, file));

describe('#21126 — la décision « sauter ou rougir » n’a qu’un site', () => {
  it('balaie bien les témoins de la passerelle (une garde négative prouve d’abord sa portée)', () => {
    expect(FILES.length).toBeGreaterThan(1000);
    expect(FILES.some((file) => file.endsWith(HELPER))).toBe(true);
  });

  it('le site UNIQUE porte la sonde, et il rougit sous CI', () => {
    const helper = readFileSync(join(GATEWAY_SRC, HELPER), 'utf8');
    expect(probesBinary(helper)).toBe(true);
    expect(helper).toContain("kind: 'fail'");
  });

  /**
   * Le témoin COMPOSE sa sonde au lieu de l'écrire : un littéral entier ici
   * serait une occurrence EXÉCUTABLE, donc une vraie entrée d'inventaire — et
   * s'exclure du balayage pour l'accommoder y ouvrirait le seul trou que ce
   * cliquet existe pour fermer.
   */
  it('le dépouillement voit une sonde de CODE et ignore une sonde CITÉE', () => {
    const probe = ['spawnSync(', "'redis-server'", ", ['--version'])"].join('');
    const cited = [` * const a = ${probe};`, `// ${probe}`].join('\n');
    const code = `const a = ${probe};`;

    expect(probesBinary(cited)).toBe(false);
    expect(probesBinary(code)).toBe(true);
    expect(probesBinary([cited, code].join('\n'))).toBe(true);
  });

  it('aucun témoin ne refait sa propre sonde de redis-server — inventaire VIDE', () => {
    expect(privateSkips).toEqual([]);
  });

  /**
   * La population se DÉRIVE, elle ne s'énumère pas.
   *
   * Ce témoin nommait « les deux suites » et en listait deux en dur. #21946 en
   * a ajouté une troisième (le plafond de grappe des budgets Socket.IO), et le
   * témoin est resté VERT en continuant d'affirmer « deux » : une liste en dur
   * ne porte pas la propriété « ce sont les suites concernées », elle porte
   * seulement « celles-là vont bien ». C'est la leçon 261, et elle valait de ce
   * cliquet-ci comme des autres.
   *
   * Le discriminant est l'IMPORT du site unique, et non la simple mention de
   * son nom : le helper DÉCLARE `describeWithRedisServer` et emploie
   * `describe.skip` à bon droit (c'est son métier), et ce fichier-ci le cite.
   * Un discriminant par mention les comptait tous les deux comme des suites
   * fautives — *un balayage qui cherche un NOM trouve aussi ceux qui en
   * parlent.* Une suite à Redis réel est une suite qui IMPORTE le helper.
   */
  it('toutes les suites à Redis réel passent par le site unique, et aucune ne se saute', () => {
    const importeLeHelper = /from\s+'[^']*redis-server-suite'/;
    const suites = testFiles(GATEWAY_SRC).filter((fichier) =>
      importeLeHelper.test(readFileSync(fichier, 'utf8'))
    );

    // Le balayage doit voir quelque chose : une garde négative qui ne balaie
    // rien reste verte (même famille que l'en-tête de ce fichier).
    expect(suites.length).toBeGreaterThanOrEqual(3);

    for (const suite of suites) {
      const source = readFileSync(suite, 'utf8');
      expect(source).not.toMatch(/\bdescribe\.skip\b/);
      expect(probesBinary(source)).toBe(false);
    }
  });
});

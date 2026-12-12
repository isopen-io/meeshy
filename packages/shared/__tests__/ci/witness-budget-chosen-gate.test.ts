import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/**
 * Le CLIQUET qui interdit à un projet de test d'HÉRITER le budget de ses
 * témoins (#23616).
 *
 * ## Ce qu'un budget hérité coûte, mesuré
 *
 * `vitest` et `jest` donnent tous deux 5 000 ms à un témoin qui ne demande
 * rien. Cette valeur n'a été mesurée contre aucune suite de ce dépôt : c'est le
 * défaut d'un cadre, pas une décision.
 *
 * **Un délai d'attente en temps de MONTRE, sous concurrence, mesure la CHARGE DU
 * RUNNER et non le code.** Mesuré sur 4 cœurs le 2026-12-12 : un témoin de
 * `packages/shared` à **185 ms isolé** (`sticker-catalogue.test.ts`) rend
 * **2 164 ms** quand la suite tourne — facteur **11,7x**. La CI lance les 541
 * fichiers sur un runner plus étroit encore, et `Tests · shared` a dépassé les
 * 5 s **deux fois** sur `dev` sans qu'une ligne de `packages/shared` ait changé
 * (runs 48856868778 et 49020610657) :
 *
 *     FAIL __tests__/sticker-ref.vectors.test.ts
 *       > un point de code seul fait une clé … sur tout l'Unicode
 *       TestTimeoutError: Test timed out in 5000ms.
 *
 * > Ce rouge a trois propriétés qui le rendent cher à lire. **Il ne rougit
 * > jamais seul** — le témoin isolé est vert, donc la première reproduction
 * > innocente le lot. **Son message désigne le témoin le plus LENT, pas la
 * > cause** — le nom du fichier devient une fausse piste, d'autant plus
 * > crédible qu'il est précis. **Et il se resserre tout seul** : chaque fichier
 * > de test ajouté au dépôt réduit la marge de tous les autres, sans que rien ne
 * > bouge dans le témoin qui tombera.
 *
 * ## Pourquoi un cliquet, et pas un quinzième budget déclaré
 *
 * La classe est connue du dépôt depuis le cycle 61 bis — le commentaire de
 * `__tests__/vectors/behaviour-matrix.test.ts` la décrit mot pour mot, et dit
 * même qu'elle est « une bombe à retardement pour tout lot un peu large », le
 * budget se resserrant à chaque fichier de test ajouté. Elle a été soldée SITE
 * PAR SITE, et la quatorzième fois est tombée le jour même de ce lot (#23416,
 * sur le témoin ci-dessus) : relevé par AST sur l'arbre fusionné, **14 blocs sur
 * 9 522 déclarent un budget**, et le témoin non déclaré le plus lent coûte
 * encore **1 391 ms en suite** (`ci/socket-event-emitter-gate.test.ts`).
 *
 * Solder un site ne ferme pas la classe — c'est la **leçon 261** du dépôt
 * appliquée à un budget : une énumération tenue à la main porte une seconde
 * affirmation (« ce sont LES sites ») que personne ne vérifie. Un commentaire,
 * lui, explique le site où il vit ; il n'a aucun moyen d'atteindre les 9 508
 * autres.
 *
 * ## Le site de la DÉCISION n'est pas forcément le fichier de configuration
 *
 * La passerelle CHOISIT son budget depuis toujours, mais pas dans sa
 * configuration : `jest.setup.js` appelle `jest.setTimeout(10000)`, et
 * `jest.config.json` ne porte aucun `testTimeout`. Un cliquet qui ne lirait que
 * les configurations l'accuserait à tort. Il résout donc le budget EFFECTIF —
 * la configuration, ou l'un de ses fichiers d'amorçage.
 *
 * ## Borne de LECTURE
 *
 * Le balayage ne parcourt pas le dépôt : il regarde la racine et les
 * répertoires de projet (`apps/*`, `services/*`, `packages/*`), où vit par
 * construction la configuration d'un lanceur de tests. **Un cliquet qui
 * parcourt tout le dépôt en synchrone est précisément le témoin coûteux que ce
 * lot existe pour nommer** — celui-ci ne doit pas devenir son propre sujet. Il
 * coûte 5 ms.
 */

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const PROJECT_PARENTS = ['apps', 'services', 'packages'] as const;

const RUNNER_CONFIG = /^(?:vitest\.config\.[cm]?ts|jest\.config(?:\..+)?\.json)$/;

type RunnerProject = {
  readonly config: string;
  readonly runner: 'vitest' | 'jest';
  readonly dir: string;
};

const projectDirs = (): readonly string[] => [
  REPO_ROOT,
  ...PROJECT_PARENTS.flatMap((parent) => {
    const base = join(REPO_ROOT, parent);
    if (!existsSync(base)) return [];
    return readdirSync(base)
      .map((entry) => join(base, entry))
      .filter((path) => statSync(path).isDirectory());
  }),
];

const discoverProjects = (): readonly RunnerProject[] =>
  projectDirs().flatMap((dir) =>
    readdirSync(dir)
      .filter((entry) => RUNNER_CONFIG.test(entry))
      .map((entry) => ({
        config: relative(REPO_ROOT, join(dir, entry)),
        runner: entry.startsWith('vitest') ? ('vitest' as const) : ('jest' as const),
        dir,
      })),
  );

const setupFilesOf = (project: RunnerProject): readonly string[] => {
  if (project.runner !== 'jest') return [];
  const config = JSON.parse(readFileSync(join(REPO_ROOT, project.config), 'utf8')) as Record<string, unknown>;
  const declared = [config.setupFiles, config.setupFilesAfterEnv].flatMap((value) =>
    Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [],
  );
  return declared.map((entry) => join(project.dir, entry.replace('<rootDir>/', '')));
};

/** Le budget EFFECTIF : déclaré par la configuration, ou posé par un amorçage. */
const choosesWitnessBudget = (project: RunnerProject): boolean => {
  const source = readFileSync(join(REPO_ROOT, project.config), 'utf8');
  if (/\btestTimeout\b/.test(source)) return true;
  return setupFilesOf(project).some(
    (file) => existsSync(file) && /\b(?:jest\.setTimeout|vi\.setConfig)\b/.test(readFileSync(file, 'utf8')),
  );
};

describe('chaque projet de test CHOISIT le budget de ses témoins (#23616)', () => {
  const projects = discoverProjects();

  it('trouve les projets de test du dépôt — un relevé vide verdirait pour rien', () => {
    expect(projects.map((project) => project.config).sort()).toContain('packages/shared/vitest.config.ts');
    expect(projects.filter((project) => project.runner === 'jest').length).toBeGreaterThanOrEqual(2);
  });

  it('aucun projet n’hérite le budget de son cadre de test', () => {
    const inherited = projects.filter((project) => !choosesWitnessBudget(project)).map((project) => project.config);

    expect(
      inherited.sort(),
      `budget HÉRITÉ (5 000 ms, que personne n’a mesuré) : ${inherited.join(', ')} — déclarer testTimeout dans la configuration, ou jest.setTimeout dans son amorçage`,
    ).toEqual([]);
  });
});

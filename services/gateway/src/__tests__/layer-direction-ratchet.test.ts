/**
 * Une couche ne charge pas celle qui l'emploie (#26482).
 *
 * Un service ou un module du temps réel qui importe une route ne se teste ni ne se réutilise sans elle, et sa règle
 * métier se cherche au mauvais endroit. Ces comptes ne peuvent que baisser : un import de moins s'écrit ici, sinon le
 * suivant reprendrait sa place sans se voir. Un import dynamique (`import()`) ne se compte pas.
 */
import { describe, it, expect } from '@jest/globals';
import { runtimeImportGraph, runtimeSpecifiersIn } from './helpers/runtime-imports';

/** Imports d'exécution à l'envers, comptés le 2026-12-26. */
const COUNTS: Readonly<Record<string, number>> = {
  'services -> routes': 13,
  'socketio -> routes': 5,
  'utils -> services': 5,
  'utils -> routes': 1,
  'utils -> socketio': 1,
  'middleware -> routes': 1,
};

const layerOf = (file: string): string => file.split('/')[0]!;

const importsAgainstTheGrain = (graph: ReadonlyMap<string, readonly string[]>, direction: string): readonly string[] =>
  [...graph].flatMap(([file, targets]) =>
    targets
      .filter((target) => `${layerOf(file)} -> ${layerOf(target)}` === direction)
      .map((target) => `${file} -> ${target}`),
  );

describe('le sens des imports de la passerelle', () => {
  const graph = runtimeImportGraph();

  it('le relevé lit toute la passerelle, compte un import d’exécution et ignore un import de type', () => {
    expect(graph.size).toBeGreaterThan(2_000);
    expect(
      runtimeSpecifiersIn(
        [
          "import { a } from './execution';",
          "import type { B } from './type';",
          "export * from '../reexport';",
          "import './effet';",
          'import {\n  c,\n} from "./guillemets";',
          "import { d } from '@meeshy/shared/utils/paquet';",
        ].join('\n'),
      ),
    ).toEqual(['./execution', '../reexport', './effet', './guillemets']);
    expect(importsAgainstTheGrain(new Map([['services/a.ts', ['routes/b.ts', 'utils/c.ts']]]), 'services -> routes')).toEqual([
      'services/a.ts -> routes/b.ts',
    ]);
  });

  it.each(Object.entries(COUNTS))('%s : %i, à réécrire ici quand le compte baisse', (direction, known) => {
    const found = importsAgainstTheGrain(graph, direction);
    expect(found.length > known ? found : []).toEqual([]);
    expect(found).toHaveLength(known);
  });
});

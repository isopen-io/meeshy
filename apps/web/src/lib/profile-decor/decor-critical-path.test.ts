import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * **LES DESSINS DE DÉCOR NE SONT PAS DANS LE CHEMIN CRITIQUE D'UN ÉCRAN DE
 * LECTURE** (#25610) — le catalogue embarqué (`catalog.ts`) importe ~1 Mo de
 * JSON (contours et cadres de bannière), 667 Ko une fois construit
 * (`use-decor-designs-*.js`). Atteint par un import STATIQUE depuis l'avatar
 * d'auteur, il passait AVANT la visionneuse de story : mesuré, 1 904 Ko et 251
 * fichiers avant le premier média de `/story/st-video`. Le contour d'un auteur
 * se décore donc après coup (`author-ring.ts`), et ce témoin garde la règle sur
 * le graphe des imports statiques de chaque écran qui ne PEINT pas de décor
 * comme contenu principal.
 */

const SRC = join(dirname(fileURLToPath(import.meta.url)), '../..');
const CATALOG = 'lib/profile-decor/catalog.ts';
const STATIC_IMPORT = /^(?:import|export)\s+(?!type\b)(?:([^'";]*?)\s+from\s+)?['"]([^'"]+)['"]/gm;

/** Un import dont tous les noms sont `type` disparaît à la construction. */
const typeOnly = (clause: string | undefined): boolean => {
  const names = /^\{([^}]*)\}$/.exec(clause?.trim() ?? '')?.[1];
  return names !== undefined && names.split(',').map((name) => name.trim()).filter((name) => name !== '').every((name) => name.startsWith('type '));
};

const staticImportsOf = (source: string): readonly string[] =>
  [...source.matchAll(STATIC_IMPORT)].flatMap(([, clause, path]) => (path === undefined || typeOnly(clause) ? [] : [path]));

const resolveSource = (from: string, spec: string): string | null => {
  const base = spec.startsWith('@/') ? join(SRC, spec.slice(2)) : spec.startsWith('.') ? join(dirname(from), spec) : null;
  if (base === null) return null;
  const found = [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')].find((path) => /\.tsx?$/.test(path) && existsSync(path));
  return found ?? null;
};

/** Les fichiers que l'écran charge AVANT de se monter : imports statiques seulement, jamais `import()` ni `import type`. */
function staticClosure(entry: string): ReadonlyMap<string, string> {
  const parents = new Map<string, string>([[entry, '']]);
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.shift() ?? '';
    for (const path of staticImportsOf(readFileSync(file, 'utf8'))) {
      const next = resolveSource(file, path);
      if (next === null || parents.has(next)) continue;
      parents.set(next, file);
      queue.push(next);
    }
  }
  return parents;
}

const chainTo = (closure: ReadonlyMap<string, string>, target: string): readonly string[] => {
  const chain: string[] = [];
  for (let at = target; at !== ''; at = closure.get(at) ?? '') chain.unshift(relative(SRC, at));
  return chain;
};

describe('le catalogue des décors hors du chemin critique (#25610)', () => {
  for (const route of ['routes/story.tsx', 'routes/thread.tsx', 'routes/conversations.tsx', 'routes/feed.tsx']) {
    test(`${route} ne charge pas les dessins de décor avant de se monter`, () => {
      const closure = staticClosure(join(SRC, route));
      const catalog = join(SRC, CATALOG);
      expect(closure.has(catalog) ? chainTo(closure, catalog) : []).toEqual([]);
    });
  }

  test('le témoin voit bien le catalogue là où il est chargé statiquement', () => {
    expect(staticClosure(join(SRC, 'lib/profile-decor/use-decor-designs.ts')).has(join(SRC, CATALOG))).toBe(true);
  });
});

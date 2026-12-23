import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * **LE GRAPHE DES IMPORTS STATIQUES D'UN ÉCRAN** — ce que le navigateur charge AVANT de le monter : `import … from` et
 * `export … from`, jamais `import()` ni `import type`. Lu sur les sources, sans construction ; `@meeshy/shared` est
 * suivi dans ses sources, où un `./x.js` désigne `./x.ts`. Partagé par les témoins de chemin critique (#25610, #25632).
 */

export const WEB_SRC = join(dirname(fileURLToPath(import.meta.url)), '..');
const SHARED = join(WEB_SRC, '../../../packages/shared');
const STATIC_IMPORT = /^(?:import|export)\s+(?!type\b)(?:([^'";]*?)\s+from\s+)?['"]([^'"]+)['"]/gm;

/** Un import dont tous les noms sont `type` disparaît à la construction. */
const typeOnly = (clause: string | undefined): boolean => {
  const names = /^\{([^}]*)\}$/.exec(clause?.trim() ?? '')?.[1];
  return names !== undefined && names.split(',').map((name) => name.trim()).filter((name) => name !== '').every((name) => name.startsWith('type '));
};

const staticImportsOf = (source: string): readonly string[] =>
  [...source.matchAll(STATIC_IMPORT)].flatMap(([, clause, path]) => (path === undefined || typeOnly(clause) ? [] : [path]));

const baseOf = (from: string, spec: string): string | null => {
  if (spec.startsWith('@/')) return join(WEB_SRC, spec.slice(2));
  if (spec.startsWith('@meeshy/shared/')) return join(SHARED, spec.slice('@meeshy/shared/'.length));
  if (spec.startsWith('.')) return join(dirname(from), spec);
  return null;
};

const resolveSource = (from: string, spec: string): string | null => {
  const raw = baseOf(from, spec);
  if (raw === null) return null;
  const base = raw.replace(/\.js$/, '');
  return [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')].find((path) => /\.tsx?$/.test(path) && existsSync(path)) ?? null;
};

/** Chaque fichier atteint, avec le fichier qui l'a importé le premier (`''` pour l'entrée). */
export function staticClosure(entry: string): ReadonlyMap<string, string> {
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

/** La chaîne d'imports qui mène de l'entrée à `target`, en chemins relatifs à `src/` ; vide si `target` n'est pas atteint. */
export function chainTo(closure: ReadonlyMap<string, string>, target: string): readonly string[] {
  if (!closure.has(target)) return [];
  const chain: string[] = [];
  for (let at = target; at !== ''; at = closure.get(at) ?? '') chain.unshift(relative(WEB_SRC, at));
  return chain;
}

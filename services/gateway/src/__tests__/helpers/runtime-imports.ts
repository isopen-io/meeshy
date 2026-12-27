/** Les imports d'exécution entre fichiers de production : un `import type` disparaît à la compilation et ne compte pas. */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

export const GATEWAY_SRC = path.resolve(__dirname, '../..');

const RUNTIME_IMPORT = /^(?:import|export)\s+(?!type\b)(?:[^'";]*?\sfrom\s+)?['"](\.[^'"]+)['"]/gm;

const productionFiles = (directory: string): readonly string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : productionFiles(file);
    return /\.ts$/.test(entry.name) && !/\.(test|d)\.ts$/.test(entry.name) ? [file] : [];
  });

const resolved = (from: string, specifier: string): string | undefined => {
  const bare = path.resolve(path.dirname(from), specifier.replace(/\.js$/, ''));
  return [`${bare}.ts`, path.join(bare, 'index.ts')].find(existsSync);
};

export const runtimeSpecifiersIn = (text: string): readonly string[] =>
  [...text.matchAll(RUNTIME_IMPORT)].map(([, specifier]) => specifier!);

/** Chemins relatifs à `src` : le fichier, puis tout ce qu'il charge dans la passerelle. */
export const runtimeImportGraph = (): ReadonlyMap<string, readonly string[]> =>
  new Map(
    productionFiles(GATEWAY_SRC).map((file) => [
      path.relative(GATEWAY_SRC, file),
      runtimeSpecifiersIn(readFileSync(file, 'utf8')).flatMap((specifier) => {
        const target = resolved(file, specifier);
        return target === undefined ? [] : [path.relative(GATEWAY_SRC, target)];
      }),
    ]),
  );

/**
 * Aucun filtre ne descend dans un champ `Json` par `path` (#26493).
 *
 * Le connecteur MongoDB de Prisma ne connaît pas `{ champ: { path: ['x'], equals } }` : il lève « Unknown argument
 * `path` » à l'exécution. `tsc` l'accepte, comme une valeur JSON quelconque, et un double de `prisma` aussi. Un chemin
 * de `Json` se filtre par une commande brute (`retractNotificationsMatching`, `$runCommandRaw`), ou après lecture.
 */
import { describe, it, expect } from '@jest/globals';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

const SRC = path.resolve(__dirname, '..');
const JSON_PATH_FILTER = /\{\s*path\s*:\s*\[[^\]]*\]\s*,\s*(?:equals|not|gte?|lte?|string_\w+|array_\w+)\b/g;

const productionFiles = (directory: string): readonly string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : productionFiles(file);
    return /(?<!\.test|\.d)\.ts$/.test(entry.name) ? [file] : [];
  });

describe('un champ Json ne se filtre pas par `path` sur MongoDB', () => {
  it('la garde reconnaît la forme refusée, et elle seule', () => {
    const refused = "where: { context: { path: ['postId'], equals: id } }";
    const accepted = "ctx.addIssue({ code: 'custom', path: ['postId'], message: 'x' })";
    expect([refused.match(JSON_PATH_FILTER)?.length, accepted.match(JSON_PATH_FILTER)]).toEqual([1, null]);
  });

  it('aucun fichier de production ne la porte', () => {
    const files = productionFiles(SRC);
    expect(files.length).toBeGreaterThan(2_000);
    expect(files.filter((file) => JSON_PATH_FILTER.test(readFileSync(file, 'utf8'))).map((file) => path.relative(SRC, file))).toEqual([]);
  });
});

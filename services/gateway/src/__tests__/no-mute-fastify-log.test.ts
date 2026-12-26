/**
 * Fastify est créé avec `logger: false` : `fastify.log.info(...)` n'écrit nulle
 * part, et les cinq lignes qui disaient quand un jeton push est rangé ou retiré
 * n'existaient dans aucun journal (#26468). Un appel direct est donc refusé ;
 * passer `fastify.log` à `logError` / `logWarn` reste permis, eux écrivent.
 */
import { describe, it, expect } from '@jest/globals';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const SRC = join(__dirname, '..');
const MUTE_CALL = /\b(?:fastify|app|server|request|req|reply)\.log\.(?:trace|debug|info|warn|error|fatal)\(/;

const productionFiles = (): readonly string[] =>
  readdirSync(SRC, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts'))
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((file) => !file.includes('__tests__'));

describe('le journal muet de Fastify', () => {
  it('n’est appelé directement par aucun fichier de production', () => {
    const files = productionFiles();
    expect(files.length).toBeGreaterThan(500);

    const mute = files.flatMap((file) =>
      readFileSync(file, 'utf8')
        .split('\n')
        .flatMap((line, index) => (MUTE_CALL.test(line) ? [`${relative(SRC, file)}:${index + 1}`] : [])),
    );

    expect(mute).toEqual([]);
  });
});

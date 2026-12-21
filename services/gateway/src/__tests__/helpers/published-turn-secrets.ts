import { execFileSync } from 'child_process';
import path from 'path';

export const REPO_ROOT = path.resolve(__dirname, '..', '..', '..', '..', '..');

export type PublishedTurnSecret = { readonly file: string; readonly line: number; readonly value: string };

const ASSIGNMENT = /^\s*(?:export\s+|-\s+)?TURN_SECRET=([^\s"'`]*)/;

/**
 * Every `TURN_SECRET=<value>` assignment line the repository publishes (env
 * files, compose lists, `export` in scripts), searched in the tracked files
 * only (`git grep`, the `git ls-files` set), never in a hand-kept list: a
 * template, an example or a script that ships a value is published, whatever
 * its length (#24188). Interpolations (`${TURN_SECRET}`) carry no value.
 */
export function publishedTurnSecrets(): readonly PublishedTurnSecret[] {
  const output = execFileSync(
    'git',
    ['grep', '-n', '-I', '--full-name', '-E', '^[[:space:]]*(export[[:space:]]+|-[[:space:]]+)?TURN_SECRET=', '--', ':/'],
    { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 },
  );
  return output
    .split('\n')
    .filter((row) => row !== '')
    .flatMap((row) => {
      const [, file, line, content] = /^([^:]+):(\d+):(.*)$/.exec(row) ?? [];
      const value = ASSIGNMENT.exec(content ?? '')?.[1];
      if (file === undefined || value === undefined || value.startsWith('${') || value.startsWith('$$')) return [];
      return [{ file, line: Number(line), value }];
    });
}

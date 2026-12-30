import { spawnSync } from 'node:child_process';
import path from 'node:path';

const PLAYER = path.resolve(__dirname, 'play-mongosh-script.cjs');
const MIGRATIONS = path.resolve(__dirname, '../../../../../packages/shared/prisma/migrations');

/** Joue une migration `.mongodb.js` sur un `mongod` réel (`startReplicaSet`), et rend sa sortie et son code. */
export function playMongoshMigration(
  url: string,
  file: string,
  env: Readonly<Record<string, string>> = {},
): { readonly code: number | null; readonly text: string } {
  const { APPLY: _apply, DRY_RUN: _dryRun, ...inherited } = process.env;
  const { status, stdout, stderr } = spawnSync('node', [PLAYER, url, path.join(MIGRATIONS, file)], {
    env: { ...inherited, ...env },
    encoding: 'utf8',
    timeout: 60_000,
  });
  return { code: status, text: `${stdout}${stderr}` };
}

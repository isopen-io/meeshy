/**
 * Un MongoDB RÉEL, en jeu de réplicas d'un nœud (#25158).
 *
 * Aucun double ne prouve qu'une écriture conditionnelle en est une : `updateMany`
 * de Prisma lit les `_id` puis écrit dessus sans refiltrer, et seul un conflit
 * d'écriture, qui n'existe que chez le vrai serveur, départage deux requêtes.
 *
 * Le client Prisma est le VRAI, pris par son chemin (`jest.config.json` met un
 * double à la place de `@meeshy/shared/prisma/client`), et il prépare aussi la
 * base : sous jest, la poignée de main du pilote `mongodb` est refusée.
 *
 * Même règle que `redis-server-suite.ts` (#21126) : binaire absent, la suite se
 * saute hors CI en le DISANT, et ROUGIT sous CI, sans échappatoire.
 */
import { describe, it, expect } from '@jest/globals';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ciDemandsRedisServer as inCi } from './redis-server-suite';

const { PrismaClient } = require(path.resolve(__dirname, '../../../../../packages/shared/prisma/client/index.js')) as typeof import('@meeshy/shared/prisma/client');

/**
 * Prisma ferme une transaction au bout de 5 s ; une machine de CI chargée s'est figée 11,8 s, et l'envoi testé a rendu
 * une panne. Ces suites prouvent ce que deux écritures simultanées laissent en base, pas la vitesse de la machine.
 */
const PATIENT = { timeout: 60_000, maxWait: 60_000 } as const;

export const realPrisma = (url: string) => new PrismaClient({ datasources: { db: { url } }, log: [], transactionOptions: PATIENT });

export type MongodSuiteVerdict = { readonly kind: 'run' } | { readonly kind: 'skip' | 'fail'; readonly reason: string };

export const mongodSuiteVerdict = ({ onPath, env }: { readonly onPath: boolean; readonly env: Readonly<Record<string, string | undefined>> }): MongodSuiteVerdict => {
  if (onPath) return { kind: 'run' };
  if (!inCi(env)) return { kind: 'skip', reason: '« mongod » absent du PATH et hors CI — suite sautée.' };
  return { kind: 'fail', reason: '« mongod » est absent du PATH : l’étape « Install mongod (gateway) » de .github/workflows/ci.yml l’installe.' };
};

const mongodOnPath = (): boolean => spawnSync('mongod', ['--version']).status === 0;

/** À la place de `describe`, pour toute suite qui exige un `mongod` réel. */
export function describeWithMongod(label: string, body: () => void): void {
  const verdict = mongodSuiteVerdict({ onPath: mongodOnPath(), env: process.env });
  if (verdict.kind === 'run') {
    describe(label, body);
    return;
  }
  if (verdict.kind === 'skip') {
    console.warn(`[${label}] ${verdict.reason}`);
    describe.skip(label, body);
    return;
  }
  describe(label, () => {
    it('exige un « mongod » réel, que la CI doit installer (#25158)', () => {
      expect(verdict.reason).toBe('');
    });
  });
}

const freePort = (): Promise<number> => new Promise((resolve, reject) => {
  const probe = createServer().once('error', reject);
  probe.listen(0, '127.0.0.1', () => {
    const { port } = probe.address() as AddressInfo;
    probe.close(() => resolve(port));
  });
});

const until = async <T>(attempt: () => Promise<T>, tries = 100): Promise<T> => {
  try {
    return await attempt();
  } catch (error) {
    if (tries <= 1) throw error;
    await new Promise((resolve) => setTimeout(resolve, 200));
    return until(attempt, tries - 1);
  }
};

export type ReplicaSet = { readonly url: (database: string) => string; readonly stop: () => Promise<void> };

/** Un `mongod` jetable, élu primaire. `stop` arrête CE processus et efface ses données. */
export async function startReplicaSet(): Promise<ReplicaSet> {
  const port = await freePort();
  const directory = mkdtempSync(path.join(tmpdir(), 'meeshy-mongod-'));
  const server = spawn('mongod', ['--replSet', 'rs0', '--port', String(port), '--bind_ip', '127.0.0.1', '--dbpath', directory], { stdio: 'ignore' });
  const closed = new Promise<void>((resolve) => { server.once('exit', () => resolve()); });
  const stop = async () => {
    server.kill('SIGKILL');
    await closed;
    rmSync(directory, { recursive: true, force: true });
  };
  const admin = realPrisma(`mongodb://127.0.0.1:${port}/admin?directConnection=true&serverSelectionTimeoutMS=1000`);
  try {
    await until(() => admin.$runCommandRaw({ replSetInitiate: { _id: 'rs0', members: [{ _id: 0, host: `127.0.0.1:${port}` }] } }));
    await until(async () => {
      const { isWritablePrimary } = await admin.$runCommandRaw({ hello: 1 }) as { readonly isWritablePrimary?: boolean };
      if (!isWritablePrimary) throw new Error('mongod n’est pas encore primaire');
    });
  } catch (error) {
    await stop();
    throw error;
  } finally {
    await admin.$disconnect();
  }
  return { url: (database) => `mongodb://127.0.0.1:${port}/${database}?replicaSet=rs0`, stop };
}

type ProfiledCount = 'docsExamined' | 'nreturned';

const countedBy = (count: ProfiledCount) => async (
  prisma: Pick<ReturnType<typeof realPrisma>, '$runCommandRaw'>,
  run: () => Promise<unknown>,
): Promise<Readonly<Record<string, number>>> => {
  await prisma.$runCommandRaw({ profile: 0 });
  await prisma.$runCommandRaw({ drop: 'system.profile' }).catch(() => undefined);
  await prisma.$runCommandRaw({ profile: 2 });
  await run();
  await prisma.$runCommandRaw({ profile: 0 });
  const { cursor } = await prisma.$runCommandRaw({ find: 'system.profile', projection: { ns: 1, [count]: 1 }, batchSize: 5_000 }) as unknown as {
    readonly cursor: { readonly firstBatch: ReadonlyArray<{ readonly ns: string } & { readonly [name in ProfiledCount]?: number }> };
  };
  return cursor.firstBatch.reduce<Record<string, number>>((total, operation) => {
    const collection = operation.ns.slice(operation.ns.indexOf('.') + 1);
    return { ...total, [collection]: (total[collection] ?? 0) + (operation[count] ?? 0) };
  }, {});
};

/** Les documents que MongoDB examine pendant `run`, par collection : le coût d'une lecture, que la machine soit chargée ou non. */
export const examinedBy = countedBy('docsExamined');

/** Les documents que MongoDB REND pendant `run`, par collection : ce que le processus reçoit et décode. */
export const returnedBy = countedBy('nreturned');

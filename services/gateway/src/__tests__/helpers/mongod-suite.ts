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

export const realPrisma = (url: string) => new PrismaClient({ datasources: { db: { url } }, log: [] });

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

type RealPrisma = ReturnType<typeof realPrisma>;

/** Ce que le serveur a RÉELLEMENT parcouru pour une opération : son plan, et le nombre de clés et de documents lus. */
export type MeasuredPlan = { readonly planSummary?: string; readonly keysExamined?: number; readonly docsExamined?: number };

/**
 * Les plans des opérations que `run` a envoyées à `collection`, dans l'ordre,
 * lus dans le profileur du serveur : c'est la requête que Prisma a vraiment
 * écrite qui est jugée, jamais une requête refaite à la main pour l'occasion.
 */
export async function plansDuring(prisma: RealPrisma, namespace: `${string}.${string}`, run: () => Promise<unknown>): Promise<readonly MeasuredPlan[]> {
  await prisma.$runCommandRaw({ profile: 2 });
  await run();
  await prisma.$runCommandRaw({ profile: 0 });
  const { cursor } = await prisma.$runCommandRaw({
    find: 'system.profile',
    filter: { ns: namespace, planSummary: { $exists: true } },
    sort: { ts: 1 },
    projection: { _id: 0, planSummary: 1, keysExamined: 1, docsExamined: 1 },
  }) as { readonly cursor?: { readonly firstBatch?: readonly MeasuredPlan[] } };
  return cursor?.firstBatch ?? [];
}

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

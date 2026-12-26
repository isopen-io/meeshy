import { createHash, randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import { rawCommandNumber } from '../services/engagement/rawCommandNumber';

/**
 * Où en est l'envoi d'une diffusion, et quel envoi a le droit de l'écrire (#26478).
 *
 * Chaque écriture porte sur UN document, sous la condition que l'envoi le tienne
 * encore : un processus qui se réveille après une reprise n'écrit plus rien, donc
 * n'écrit plus à personne. Commande brute, pas `updateMany` : celui-ci ouvre une
 * transaction, que l'autre canal de la même diffusion peut faire échouer.
 */
export type ProgressDb = Pick<PrismaClient, '$runCommandRaw' | 'adminBroadcast'>;

export type BroadcastProgress = {
  readonly emailRunId: string | null;
  readonly emailAttemptId: string | null;
  readonly emailCursorId: string | null;
  readonly inAppRunId: string | null;
  readonly inAppCursorId: string | null;
};

type Fields = Readonly<Record<string, unknown>>;

const NOTHING_SENT: BroadcastProgress = { emailRunId: null, emailAttemptId: null, emailCursorId: null, inAppRunId: null, inAppCursorId: null };

export const objectId = (id: string) => ({ $oid: id });
export const newRunId = (): string => randomUUID();

const encoded = (value: unknown): unknown => {
  if (value instanceof Date) return { $date: value.toISOString() };
  if (Array.isArray(value)) return value.map(encoded);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, encoded(entry)]));
};

/** Écrit l'état d'une diffusion si `lock` la désigne encore ; `false` sinon, sans rien écrire. */
export async function writeBroadcast(prisma: ProgressDb, lock: Fields, set: Fields, now: Date = new Date()): Promise<boolean> {
  const command = { update: 'AdminBroadcast', updates: [{ q: encoded(lock), u: { $set: encoded({ ...set, updatedAt: now }) } }] };
  const reply = await prisma.$runCommandRaw(command as Prisma.InputJsonObject);
  return rawCommandNumber(reply.n) === 1;
}

/** Un champ absent se lit `null` : une diffusion partie avant cette règle n'a ni envoi ni curseur. */
export async function readProgress(prisma: ProgressDb, broadcastId: string): Promise<BroadcastProgress> {
  const orNull = (field: string) => ({ $ifNull: [{ $toString: `$${field}` }, null] });
  const rows = await prisma.adminBroadcast.aggregateRaw({
    pipeline: [
      { $match: { _id: objectId(broadcastId) } },
      { $project: { _id: 0, ...Object.fromEntries(Object.keys(NOTHING_SENT).map((field) => [field, orNull(field)])) } },
    ],
  });
  return (rows as unknown as readonly BroadcastProgress[])[0] ?? NOTHING_SENT;
}

/** La diffusion telle que l'administration la lit : la progression interne n'en fait pas partie. */
export function servedBroadcast<T extends object>(broadcast: T): T {
  return Object.fromEntries(Object.entries(broadcast).filter(([field]) => !(field in NOTHING_SENT))) as T;
}

/** L'`_id` de l'annonce d'une personne dans une publication : la base refuse de la créer deux fois. */
export const inAppNotificationId = (p: { readonly broadcastId: string; readonly publishedAt: Date | null; readonly userId: string }): string =>
  createHash('sha256').update(`broadcast-inapp:${p.broadcastId}:${p.publishedAt?.getTime() ?? 0}:${p.userId}`).digest('hex').slice(0, 24);

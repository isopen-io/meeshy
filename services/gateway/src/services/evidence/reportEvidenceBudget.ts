/**
 * CE QU'UNE PERSONNE PEUT FAIRE GARDER EN UN JOUR (#26336) : des copies et des
 * octets. Un signalement n'est jamais refusé pour autant : au-delà, il part avec
 * ce qui a été gardé, et son accusé dit combien de messages il porte.
 *
 * Un refus rend sa part : un fichier trop lourd ne ferme pas la porte au suivant.
 * Redis en panne, rien n'est compté et tout passe, comme les autres budgets.
 */
import type { FastifyInstance } from 'fastify';
import { createCustomRateLimiter, type RateLimiter } from '../../utils/rate-limiter';

export const REPORT_EVIDENCE_BUDGET = { copiesPerDay: 1_000, fileMebibytesPerDay: 500 } as const;

export type EvidenceBudget = {
  readonly copy: () => Promise<boolean>;
  readonly file: (bytes: number) => Promise<boolean>;
};

const DAY_MS = 24 * 60 * 60 * 1000;
const MEBIBYTE = 1024 * 1024;

type Buckets = { readonly copies: RateLimiter; readonly files: RateLimiter };

/** Un jeu de seaux par serveur : sans Redis, chaque limiteur compte pour lui seul. */
const BUCKETS = new WeakMap<object, Buckets>();

function bucketsOf(fastify: FastifyInstance): Buckets {
  const known = BUCKETS.get(fastify.server);
  if (known) return known;
  const redis = fastify.redis ?? undefined;
  const made: Buckets = {
    copies: createCustomRateLimiter({ max: REPORT_EVIDENCE_BUDGET.copiesPerDay, windowMs: DAY_MS, keyPrefix: 'reports:evidence:copies' }, redis),
    files: createCustomRateLimiter({ max: REPORT_EVIDENCE_BUDGET.fileMebibytesPerDay, windowMs: DAY_MS, keyPrefix: 'reports:evidence:mib' }, redis),
  };
  BUCKETS.set(fastify.server, made);
  return made;
}

async function spend(bucket: RateLimiter, key: string, cost: number): Promise<boolean> {
  const info = await bucket.consume(key, cost);
  if (info?.retryAfter === undefined) return true;
  await bucket.release(key, cost);
  return false;
}

/** `key` nomme qui signale : son compte, ou l'adresse d'un invité, dont l'identité se refait en un lien. */
export function reportEvidenceBudget(fastify: FastifyInstance, key: string): EvidenceBudget {
  const { copies, files } = bucketsOf(fastify);
  return {
    copy: () => spend(copies, key, 1),
    file: (bytes) => spend(files, key, Math.max(1, Math.ceil(bytes / MEBIBYTE))),
  };
}

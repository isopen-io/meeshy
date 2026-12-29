import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { pingBase } from '../../services/admin/platform-probes';

const VERDICT_TTL_MS = 2_000;

/**
 * « La base répond-elle ? », au plus un ping toutes les deux secondes et partagé par les appels en rafale : les sondes de
 * santé sont exemptées du limiteur de débit, donc leur coût ne peut pas dépendre du nombre d'appels.
 */
export function databaseReadiness(prisma: PrismaClient): () => Promise<boolean> {
  let last: { readonly askedAt: number; readonly ready: Promise<boolean> } | null = null;
  return () => {
    const now = Date.now();
    if (last === null || now - last.askedAt > VERDICT_TTL_MS) {
      last = { askedAt: now, ready: pingBase(prisma).then((latency) => latency !== null, () => false) };
    }
    return last.ready;
  };
}

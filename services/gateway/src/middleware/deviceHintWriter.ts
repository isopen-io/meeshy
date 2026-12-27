import type { FastifyRequest } from 'fastify';
import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import { differsOrUnset } from '../utils/prisma-unset';
import { logger } from '../utils/logger';

/** Délai minimal entre deux écritures du même indice pour le même compte. */
const DEBOUNCE_MS = 5 * 60 * 1000;

/** Comptes suivis au plus : au-delà, les entrées périmées partent, puis les plus anciennes. */
export const MAX_TRACKED_USERS = 10_000;

type DeviceHintField = 'deviceLocale' | 'deviceCountry';

/**
 * Ce que `request.user` porte : `{ userId, isAnonymous }` en production,
 * `{ id, <indice> }` dans les témoins.
 */
type DeviceHintUser = {
  readonly id?: string;
  readonly userId?: string;
  readonly isAnonymous?: boolean;
} & { readonly [field in DeviceHintField]?: string | null };

const userIdOf = (user: DeviceHintUser): string | undefined => user.id || user.userId || undefined;

/**
 * Garde en base l'indice qu'un appareil envoie à chaque requête (sa langue, son
 * pays), sans que la requête en paie le prix :
 *
 * - la place est prise AVANT l'écriture, donc une rafale de requêtes du même
 *   compte n'écrit qu'une fois (vingt requêtes : 476 à 698 opérations MongoDB
 *   avant, 2 après, parce que des écritures du même document se rejouent) ;
 * - une valeur déjà en base n'écrit rien ;
 * - une écriture perdue rend sa place, et n'échoue jamais la requête.
 */
export function createDeviceHintWriter(field: DeviceHintField) {
  const claimedAt = new Map<string, number>();

  const makeRoom = (now: number): void => {
    for (const [id, at] of claimedAt) {
      if (now - at >= DEBOUNCE_MS) claimedAt.delete(id);
    }
    for (const id of claimedAt.keys()) {
      if (claimedAt.size < MAX_TRACKED_USERS) return;
      claimedAt.delete(id);
    }
  };

  const claim = (userId: string): boolean => {
    const now = Date.now();
    const last = claimedAt.get(userId);
    if (last !== undefined && now - last < DEBOUNCE_MS) return false;
    if (last === undefined && claimedAt.size >= MAX_TRACKED_USERS) makeRoom(now);
    claimedAt.set(userId, now);
    return true;
  };

  return {
    claimedAt,
    async write(req: FastifyRequest, value: string, prismaOverride?: PrismaClient): Promise<void> {
      const user = (req as FastifyRequest & { user?: DeviceHintUser }).user;
      if (!user || user.isAnonymous === true || user[field] === value) return;
      const userId = userIdOf(user);
      if (!userId) return;

      const prisma = prismaOverride ?? (req as FastifyRequest & { server: { prisma?: PrismaClient } }).server.prisma;
      if (!prisma) {
        logger.warn('device hint: prisma unavailable, skipping persist', { field, userId });
        return;
      }
      if (!claim(userId)) return;

      const where: Prisma.UserWhereInput = { id: userId, ...differsOrUnset(field, value) };
      const data: Prisma.UserUpdateManyMutationInput = { [field]: value };
      try {
        await prisma.user.updateMany({ where, data });
      } catch (err) {
        claimedAt.delete(userId);
        logger.warn('device hint: persist failed', {
          field,
          userId,
          value,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    },
  };
}

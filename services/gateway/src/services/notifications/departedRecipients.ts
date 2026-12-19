import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { notificationLogger } from '../../utils/logger-enhanced';

/**
 * Les destinataires d'une notification de CONVERSATION dont le compte existe encore (#19224, suivi de #14260).
 *
 * La purge d'un compte supprimé laisse ses participations actives (seul le nom est anonymisé), et une désactivation
 * par l'administration ne les touche pas : tout éventail qui lit les membres d'une conversation les compte donc. Les
 * éventails de messages et de mentions jugent l'état du compte sur leur propre lecture des participants
 * (`messaging/departedAccounts.ts`) ; celui-ci sert les autres — réaction, arrivée, exclusion, départ, rôle, ajout,
 * invitation, appel manqué — en UNE lecture pour toute l'audience, jamais une par destinataire.
 *
 * La lecture cherche les comptes PARTIS (désactivé, supprimé, ou `isActive` faux) plutôt que les vivants : un compte
 * jamais supprimé n'a pas de clé `deletedAt`, et `{ not: null }` ne l'apparie pas (leçon 318) — il n'existe donc
 * aucune forme où l'absence de la clé ferait taire un vivant. Une lecture en échec n'envoie rien : prévenir un compte
 * supprimé est une fuite (son nom est réattribuable, ses jetons peuvent survivre), une notification d'ambiance
 * manquée ne l'est pas.
 */
export async function withoutDepartedAccounts(
  prisma: Pick<PrismaClient, 'user'>,
  userIds: readonly string[]
): Promise<string[]> {
  const audience = [...new Set(userIds)];
  if (audience.length === 0) return [];
  try {
    const departed = await prisma.user.findMany({
      where: {
        id: { in: audience },
        OR: [{ isActive: false }, { deletedAt: { not: null } }, { deactivatedAt: { not: null } }],
      },
      select: { id: true },
    });
    const gone = new Set(departed.map((row) => row.id));
    return audience.filter((id) => !gone.has(id));
  } catch (error) {
    notificationLogger.error('État des comptes illisible : notification de conversation retenue', {
      audienceSize: audience.length,
      error: error instanceof Error ? error.message : String(error),
    });
    return [];
  }
}

export const isReachableAccount = async (prisma: Pick<PrismaClient, 'user'>, userId: string): Promise<boolean> =>
  (await withoutDepartedAccounts(prisma, [userId])).length === 1;

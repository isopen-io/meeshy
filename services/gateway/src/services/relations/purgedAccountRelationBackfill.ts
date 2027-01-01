/**
 * LE RATTRAPAGE DES ORPHELINS DE RELATION DES COMPTES DÉJÀ PURGÉS (#14461).
 *
 * `purgeAccountIsolatedData` efface, à la purge d'un compte, ses
 * consentements de cercle (`RelationFeatureSetting`, `ownerId` ou `otherId`)
 * et ses demandes de lien (`FriendRequest`, `senderId` ou `receiverId`,
 * #14448). Un compte purgé AVANT ce lot garde ces lignes : une demande
 * acceptée orpheline refait du compte supprimé un Ami de ses anciens liens,
 * une demande en attente reste dans la boîte du destinataire.
 *
 * Comme le rattrapage des packs, ce balayage retrouve ces comptes par leur
 * identité ANONYMISÉE — jamais par le seul préfixe : « compte-supprime- »
 * est un pseudo recevable qu'un compte vivant peut porter. Seul le pseudo
 * EXACT — préfixe + l'id du compte lui-même — prouve l'anonymisation.
 *
 * `dryRun` compte par `count`, sans rien écrire ; en écriture, `deleteMany`
 * en `OR` sur les deux champs de chaque table, tous statuts confondus.
 * Idempotent : rejoué, il ne trouve plus rien. Une panne de suppression
 * propage : aucun rapport « purgé » mensonger.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { ANONYMIZED_USERNAME_PREFIX, anonymizedUsername } from '../AccountPurgeService';
import { prefixRange } from '../../utils/prefix-range';

export type PurgedRelationOrphanSummary = {
  readonly relationConsents: number;
  readonly friendRequests: number;
};

export type PurgedRelationOrphansOptions = {
  readonly dryRun: boolean;
  readonly batchSize?: number;
  readonly onAccount?: (userId: string, summary: PurgedRelationOrphanSummary) => void;
};

export type PurgedRelationOrphansReport = {
  readonly accountsScanned: number;
  readonly accountsWithData: number;
  readonly relationConsents: number;
  readonly friendRequests: number;
};

export type PurgedRelationOrphansDb = Pick<PrismaClient, 'user' | 'relationFeatureSetting' | 'friendRequest'>;

const consentWhere = (userId: string) => ({ OR: [{ ownerId: userId }, { otherId: userId }] });
const friendRequestWhere = (userId: string) => ({ OR: [{ senderId: userId }, { receiverId: userId }] });

async function eraseOrCount(
  db: PurgedRelationOrphansDb,
  userId: string,
  dryRun: boolean,
): Promise<PurgedRelationOrphanSummary> {
  if (dryRun) {
    const relationConsents = await db.relationFeatureSetting.count({ where: consentWhere(userId) });
    const friendRequests = await db.friendRequest.count({ where: friendRequestWhere(userId) });
    return { relationConsents, friendRequests };
  }
  const consents = await db.relationFeatureSetting.deleteMany({ where: consentWhere(userId) });
  const requests = await db.friendRequest.deleteMany({ where: friendRequestWhere(userId) });
  return { relationConsents: consents.count, friendRequests: requests.count };
}

export async function backfillPurgedRelationOrphans(
  db: PurgedRelationOrphansDb,
  options: PurgedRelationOrphansOptions,
): Promise<PurgedRelationOrphansReport> {
  const take = options.batchSize ?? 200;
  let cursor: string | null = null;
  let report: PurgedRelationOrphansReport = { accountsScanned: 0, accountsWithData: 0, relationConsents: 0, friendRequests: 0 };

  for (;;) {
    const accounts: readonly { id: string; username: string }[] = await db.user.findMany({
      where: { username: prefixRange(ANONYMIZED_USERNAME_PREFIX), ...(cursor ? { id: { gt: cursor } } : {}) },
      select: { id: true, username: true },
      orderBy: { id: 'asc' },
      take,
    });
    const anonymized = accounts.filter(({ id, username }) => username === anonymizedUsername(id));
    for (const { id } of anonymized) {
      const summary = await eraseOrCount(db, id, options.dryRun);
      options.onAccount?.(id, summary);
      report = {
        accountsScanned: report.accountsScanned + 1,
        accountsWithData: report.accountsWithData + (summary.relationConsents === 0 && summary.friendRequests === 0 ? 0 : 1),
        relationConsents: report.relationConsents + summary.relationConsents,
        friendRequests: report.friendRequests + summary.friendRequests,
      };
    }
    if (accounts.length < take) return report;
    cursor = accounts[accounts.length - 1].id;
  }
}

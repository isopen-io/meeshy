/**
 * « N en ligne » d'une communauté (#18014) — un AGRÉGAT sans identité, la
 * seule présence que la co-appartenance a le droit de révéler (directive
 * 2026-08-25, `resolvePresenceVisibility`).
 *
 * Un compte n'est anonyme que s'il couvre assez de monde : sous
 * {@link ONLINE_COUNT_ANONYMITY_FLOOR} autres membres actifs, « 1 en ligne »
 * désigne quelqu'un, et rien n'est servi (`null`) ; ce plancher ne compte que
 * des comptes VIVANTS, sans quoi dix comptes désactivés le franchiraient.
 * Au-dessus, ne compte qu'un compte vivant qui a laissé `showOnlineStatus`
 * ouvert ; une préférence illisible ne compte pas. « En ligne » suit la
 * règle 1/3/5 (`getUserPresenceStatus`).
 *
 * Le compte ne dépend PAS du lecteur, hormis qu'il s'en exclut (il connaît
 * son propre état) : un filtre de blocage ferait du geste « bloquer, relire,
 * débloquer » un oracle de la présence de la cible (revue adversariale).
 *
 * Risque résiduel, déclaré : un compte exact sur un ensemble que l'attaquant
 * peuple lui-même (communauté fabriquée, ajout sans accord — #16669) dit
 * encore si la cible est en ligne. Ce lot ne part pas avant la décision du
 * porteur sur la parade (#18014).
 *
 * La base ne rend que les comptes actifs DANS LA FENÊTRE, et au plus
 * {@link ONLINE_COUNT_SCAN_CAP}. Les comptes se cherchent par leurs identifiants,
 * en langage Mongo : demandés par la relation `user`, ils se joignaient un par un
 * à toute la communauté, deux fois ; et Prisma traduit une longue liste en autant
 * d'égalités, au coût de son carré (#26473).
 */
import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import {
  getUserPresenceStatus,
  PRESENCE_IDLE_WINDOW_MS,
} from '@meeshy/shared/utils/user-presence';
import type { PrivacyPreferencesService } from './PrivacyPreferencesService';
import { activeMembers } from './community-activity-reads';

export const ONLINE_COUNT_ANONYMITY_FLOOR = 10;
export const ONLINE_COUNT_SCAN_CAP = 1000;

export type OnlineCountParams = {
  readonly prisma: Pick<PrismaClient, 'communityMember' | 'user'>;
  readonly privacy: Pick<PrivacyPreferencesService, 'getPreferencesForUsers'>;
  readonly communityId: string;
  readonly viewerId: string;
  readonly now?: Date;
};

type RawAccount = {
  readonly _id: { readonly $oid: string };
  readonly isOnline?: boolean;
  readonly lastActiveAt?: { readonly $date: string } | null;
};

/** `USABLE_ACCOUNT_WHERE` en langage Mongo, où `null` apparie AUSSI le champ absent. */
const USABLE_ACCOUNT_FILTER = { isActive: true, deletedAt: null, deactivatedAt: null } as const;

const readUsableAccounts = async (
  prisma: OnlineCountParams['prisma'],
  ids: readonly string[],
  { filter = {}, projection, limit }: { readonly filter?: Prisma.InputJsonObject; readonly projection: Prisma.InputJsonObject; readonly limit: number },
): Promise<readonly RawAccount[]> =>
  (await prisma.user.findRaw({
    filter: { ...USABLE_ACCOUNT_FILTER, ...filter, _id: { $in: ids.map(($oid) => ({ $oid })) } },
    options: { projection, limit },
  })) as unknown as readonly RawAccount[];

const isOnlineAt = (now: Date) => ({ isOnline, lastActiveAt }: RawAccount): boolean =>
  getUserPresenceStatus({ isOnline, lastActiveAt: lastActiveAt?.$date }, now.getTime()) === 'online';

/** Le plancher compte des ADHÉSIONS à un compte vivant : dix comptes suffisent à le savoir franchi. */
async function reachesAnonymityFloor(prisma: OnlineCountParams['prisma'], memberIds: readonly string[]): Promise<boolean> {
  if (memberIds.length < ONLINE_COUNT_ANONYMITY_FLOOR) return false;
  const usable = await readUsableAccounts(prisma, memberIds, { projection: { _id: 1 }, limit: ONLINE_COUNT_ANONYMITY_FLOOR });
  const usableIds = new Set(usable.map((account) => account._id.$oid));
  return memberIds.filter((id) => usableIds.has(id)).length >= ONLINE_COUNT_ANONYMITY_FLOOR;
}

export async function countOnlineMembers(params: OnlineCountParams): Promise<number | null> {
  const { prisma, privacy, communityId, viewerId } = params;
  const now = params.now ?? new Date();

  const members = await prisma.communityMember.findMany({
    where: { communityId, ...activeMembers, userId: { not: viewerId } },
    select: { userId: true },
  });
  const memberIds = members.map((member) => member.userId);
  if (!(await reachesAnonymityFloor(prisma, memberIds))) return null;

  const since = new Date(now.getTime() - PRESENCE_IDLE_WINDOW_MS);
  const recent = await readUsableAccounts(prisma, memberIds, {
    filter: { $or: [{ isOnline: true }, { lastActiveAt: { $gte: { $date: since.toISOString() } } }] },
    projection: { isOnline: 1, lastActiveAt: 1 },
    limit: ONLINE_COUNT_SCAN_CAP,
  });
  const onlineIds = recent.filter(isOnlineAt(now)).map((account) => account._id.$oid);
  if (onlineIds.length === 0) return 0;

  const prefs = await privacy.getPreferencesForUsers(onlineIds.map((id) => ({ id, isAnonymous: false })));
  return onlineIds.filter((id) => prefs.get(id)?.showOnlineStatus === true).length;
}

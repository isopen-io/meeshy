import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { exitCommunitySalonsOf, type SalonExit, type SalonExitDeps } from './communitySalonExit';
import { enhancedLogger } from '../../utils/logger-enhanced.js';

const logger = enhancedLogger.child({ module: 'CommunitySalonReconciliation' });

/** Les anciens membres se relisent par pages : une communauté peut en compter des milliers. */
export const SALON_RECONCILIATION_PAGE = 500;

/** Les communautés privées rattrapées par passe du balayage horaire. */
export const SALON_RECONCILIATION_COMMUNITIES = 50;

const NO_EXIT: SalonExit = { exitedConversationIds: [], announcements: Promise.resolve() };

type ReconciliationPrisma = Pick<PrismaClient, 'community' | 'communityMember'>;

async function departedMembersOf(
  prisma: ReconciliationPrisma,
  community: { readonly id: string; readonly createdBy: string },
): Promise<readonly string[]> {
  const departed: string[] = [];
  let after: string | null = null;
  for (;;) {
    const page: ReadonlyArray<{ id: string; userId: string }> = await prisma.communityMember.findMany({
      where: { communityId: community.id, isActive: false, ...(after ? { id: { gt: after } } : {}) },
      select: { id: true, userId: true },
      orderBy: { id: 'asc' },
      take: SALON_RECONCILIATION_PAGE,
    });
    const candidates = [...new Set(page.map((row) => row.userId))].filter((userId) => userId !== community.createdBy);
    if (candidates.length > 0) {
      // Aucun index unique ne tient la paire (#16696) : une ligne ACTIVE à côté
      // d'une inactive fait foi, la personne est membre.
      const stillMembers = await prisma.communityMember.findMany({
        where: { communityId: community.id, isActive: true, userId: { in: candidates } },
        select: { userId: true },
      });
      const members = new Set(stillMembers.map((row) => row.userId));
      departed.push(...candidates.filter((userId) => !members.has(userId)));
    }
    if (page.length < SALON_RECONCILIATION_PAGE) return [...new Set(departed)];
    after = page[page.length - 1].id;
  }
}

/**
 * LE RATTRAPAGE d'une sortie de salon perdue (#16711).
 *
 * `exitCommunitySalons` ne rejette jamais : une lecture des salons qui lève y
 * laisse l'ancien membre occupant actif, et la route de départ a déjà répondu
 * 200. Ici, les ANCIENS membres d'une communauté PRIVÉE (vivante ou désactivée)
 * — une ligne inactive, aucune active, hors créateur — repassent par la sortie
 * de #16704, qui ne touche que des lignes `Participant` encore actives : le
 * rattrapage est donc idempotent, et une personne déjà sortie n'est ni réécrite
 * ni réannoncée.
 *
 * Deux populations sont laissées hors de portée, par décision :
 * - un occupant qui n'a JAMAIS été membre : ce n'est pas une sortie perdue,
 *   c'est la question de la bascule en privée (#16723), tranchée à la bascule ;
 * - une communauté PUBLIQUE désactivée : sa désactivation décide seule de qui
 *   sort (#16739), et un MODERATOR la désactive sans faire sortir personne.
 *
 * Ne rejette jamais : une panne se rattrape au passage suivant.
 */
export async function reconcileCommunitySalons(
  deps: SalonExitDeps,
  request: { readonly communityId: string; readonly now: Date },
): Promise<SalonExit> {
  try {
    const community = await deps.prisma.community.findFirst({
      where: { id: request.communityId },
      select: { id: true, createdBy: true, isPrivate: true },
    });
    if (!community?.isPrivate) return NO_EXIT;
    const userIds = await departedMembersOf(deps.prisma, community);
    if (userIds.length === 0) return NO_EXIT;
    return await exitCommunitySalonsOf(deps, { communityId: community.id, userIds, now: request.now });
  } catch (error) {
    logger.error('Community salon reconciliation failed', { communityId: request.communityId, error });
    return NO_EXIT;
  }
}

/**
 * Une passe du balayage tournant (#16711) : `take` communautés privées après
 * `after`, dans l'ordre des identifiants. Rend le curseur de la passe suivante,
 * `null` quand la page n'était pas pleine (le tour repart du début). Les
 * annonces de chaque sortie sont attendues : une passe qui rend la main a fini
 * ce qu'elle a commencé, et la suivante ne la double pas.
 */
export async function reconcilePrivateCommunitySalons(
  deps: SalonExitDeps,
  pass: { readonly after: string | null; readonly take: number; readonly now: Date },
): Promise<{ readonly next: string | null }> {
  const communities = await deps.prisma.community.findMany({
    where: { isPrivate: true, ...(pass.after ? { id: { gt: pass.after } } : {}) },
    select: { id: true },
    orderBy: { id: 'asc' },
    take: pass.take,
  });
  for (const { id } of communities) {
    const exit = await reconcileCommunitySalons(deps, { communityId: id, now: pass.now });
    await exit.announcements;
  }
  return { next: communities.length === pass.take ? communities[communities.length - 1].id : null };
}

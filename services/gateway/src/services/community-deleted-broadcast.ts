/**
 * `community:deleted` (#19590, dernière tranche de #16857) — la disparition
 * d'une communauté, à jour chez ses membres.
 *
 * Supprimer une communauté (son créateur) ou la désactiver (l'équipe)
 * n'émettait rien : chez les autres membres, elle restait dans la liste et son
 * détail ouvert restait actionnable jusqu'à la péremption du cache, puis chaque
 * geste échouait en 404.
 *
 * Règles, gardées par `__tests__/unit/services/community-deleted-broadcast.test.ts` :
 *  - l'audience (membres ACTIFS ∪ créateur) se lit AVANT l'écriture : la
 *    suppression efface les lignes d'appartenance, et une communauté déjà
 *    désactivée n'existait plus pour personne ;
 *  - une lecture qui échoue rend une audience vide : l'annonce ne fait jamais
 *    échouer la suppression ;
 *  - la charge ne dit que ce qui a disparu, pourquoi et quand
 *    (`CommunityDeletedEventData`) : ni membres, ni créateur, ni identité ;
 *  - un envoi qui lève n'arrête pas les autres ;
 *  - l'envoi part après la réponse, jamais en ligne.
 */

import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import {
  SERVER_EVENTS,
  type CommunityDeletedEventData,
  type CommunityDeletedReason,
} from '@meeshy/shared/types/socketio-events';
import { enhancedLogger } from '../utils/logger-enhanced.js';
import { deferAfterResponse, type AfterResponse } from '../utils/after-response.js';
import { broadcastToUser } from '../utils/socket-broadcast';
import { evictFormerCommunity, rejudgePostRoomsInProcess } from '../socketio/postRoomAccess';
import { activeMembers, openCommunities } from './community-activity-reads';

const logger = enhancedLogger.child({ module: 'CommunityDeletedBroadcast' });

export type CommunityDeletedDeps = {
  readonly deliver: (userId: string, payload: CommunityDeletedEventData) => void;
  readonly now?: () => Date;
};

export type CommunityDeletedRequest = {
  readonly communityId: string;
  readonly reason: CommunityDeletedReason;
  readonly audience: readonly string[];
};

/**
 * Ce que la lecture de l'audience PEUT dire, et elle a deux réponses (#23643).
 *
 * Une audience VIDE est le cas nominal d'une communauté déjà inactive ou
 * inconnue — elle n'existait plus pour personne. Une lecture EN ÉCHEC
 * n'établit rien. Les deux rendaient `[]`, et comme
 * `scheduleCommunityDeletedBroadcast` s'arrête net sur une audience vide, la
 * panne faisait taire la diffusion ENTIÈRE sans laisser de trace exploitable.
 */
export type CommunityDeletedAudience =
  | { readonly kind: 'read'; readonly audience: readonly string[] }
  | { readonly kind: 'unreadable' };

/**
 * QUI PERD LA COMMUNAUTÉ — et la lecture DIT quand elle n'a rien pu établir.
 *
 * Cette perte-ci ne se rattrape JAMAIS, et c'est ce qui la distingue des autres
 * vides de la même famille : l'audience doit être lue AVANT la suppression (la
 * transaction fait un `deleteMany` DUR sur `communityMember`), donc après, il
 * n'y a plus rien à relire. Un rejeu rendrait une audience vide qui aurait
 * l'air d'un succès.
 */
export async function readCommunityDeletedAudience(
  prisma: Pick<PrismaClient, 'community' | 'communityMember'>,
  communityId: string,
): Promise<CommunityDeletedAudience> {
  try {
    const community = await prisma.community.findFirst({
      where: { id: communityId, ...openCommunities },
      select: { createdBy: true },
    });
    if (!community) return { kind: 'read', audience: [] };
    const members = await prisma.communityMember.findMany({
      where: { communityId, ...activeMembers },
      select: { userId: true },
    });
    return { kind: 'read', audience: [...new Set([...members.map((m) => m.userId), community.createdBy])] };
  } catch (error) {
    logger.warn('community:deleted audience read failed', { communityId, error });
    return { kind: 'unreadable' };
  }
}

/**
 * L'audience à SERVIR : celle qu'on a lue, ou le CRÉATEUR seul quand on n'a
 * rien pu lire (#23643).
 *
 * Trois arbitrages, écrits parce qu'ils ne se devinent pas :
 *
 * - **on ne REFUSE pas la suppression.** L'événement est une commodité de
 *   vivacité : un membre qui ne le reçoit pas garde une entrée fantôme jusqu'à
 *   sa prochaine lecture, qui est AUTORITATIVE. Bloquer un geste explicite et
 *   légitime de l'utilisateur pour un accroc de lecture étranger serait
 *   disproportionné.
 * - **on ne RÉESSAIE pas la lecture.** Un réessai sur une panne inconnue double
 *   la latence d'un chemin destructeur sans borner l'issue, et il ferait deux
 *   mécanismes pour une seule propriété.
 * - **le créateur est le seul destinataire qu'on nomme SANS lecture** (les deux
 *   appelants l'ont déjà en main pour leur contrôle d'autorisation). Le servir
 *   répare ses AUTRES appareils, qui garderaient le fantôme comme les membres.
 *   Ce n'est pas tout ce qu'on voudrait, c'est tout ce qu'on sait.
 */
export const servedCommunityDeletedAudience = (
  verdict: CommunityDeletedAudience,
  creatorId: string,
): readonly string[] => (verdict.kind === 'read' ? verdict.audience : [creatorId]);

export function deliverCommunityDeleted(deps: CommunityDeletedDeps, request: CommunityDeletedRequest): number {
  const payload: CommunityDeletedEventData = {
    communityId: request.communityId,
    reason: request.reason,
    at: (deps.now ?? (() => new Date()))().toISOString(),
  };
  const delivered = request.audience.map((userId) => {
    try {
      deps.deliver(userId, payload);
      return 1;
    } catch (error) {
      logger.warn('community:deleted emit failed', { communityId: request.communityId, error });
      return 0;
    }
  });
  return delivered.reduce<number>((sum, one) => sum + one, 0);
}

export function scheduleCommunityDeletedBroadcast(
  deps: CommunityDeletedDeps,
  request: CommunityDeletedRequest,
  options: { readonly afterResponse?: AfterResponse } = {},
): void {
  if (request.audience.length === 0) return;
  (options.afterResponse ?? deferAfterResponse)(async () => {
    // #20576 — les publications que la communauté ouvrait se ferment avec elle.
    rejudgePostRoomsInProcess((access) => evictFormerCommunity(access, request.audience));
    deliverCommunityDeleted(deps, request);
  }, 'community-deleted-broadcast');
}

/** Le branchement des routes : la room personnelle de chaque destinataire, par la porte d'émission typée. */
export function scheduleCommunityDeletedBroadcastFrom(fastify: FastifyInstance, request: CommunityDeletedRequest): void {
  scheduleCommunityDeletedBroadcast(
    {
      deliver: (userId, payload) => {
        broadcastToUser(fastify, userId, SERVER_EVENTS.COMMUNITY_DELETED, payload);
      },
    },
    request,
  );
}

/**
 * Un lien vient de changer : les deux caches d'amis — l'audience temps réel du
 * social (30 s, mémoire du process) et celle du fil (`feed:friends:`, 300 s) — ne
 * se rafraîchissent pas seuls (#13927), ni les salles de publication déjà rejointes
 * (#7416). Le site des écrivains de lien qui ont Fastify en main : l'acceptation, la
 * rupture, la baisse, le rituel. La Connaissance automatique rejuge les salles par
 * son propre défaut (`autoAcquaintance.ts`, `forgetCircles`) ; le contact par message
 * direct, la communauté, l'échéance et la modération ont leurs sites (#20576, `postRoomAccess.ts`).
 */
import type { FastifyInstance } from 'fastify';
import { logError } from '../../utils/logger';
import { getCacheStore } from '../CacheStore';
import { invalidateFeedFriends } from '../posts/feedFriends';
import { teamAccountIds } from './teamPeers';
import { evictReadersFromPostRoomsTheyLost } from '../../socketio/postRoomAccess';

export async function forgetFriends(fastify: FastifyInstance, ids: ReadonlyArray<string>): Promise<void> {
  ids.forEach((id) => fastify.socialEvents?.invalidateFriendsCache(id));
  try {
    await invalidateFeedFriends(getCacheStore(), ids);
  } catch (error) {
    logError(fastify.log, 'Error invalidating the feed friends cache:', error);
  }
  // #7416 — et chacun sort des salles de publication que le lien ne lui ouvre plus.
  const report = (error: unknown) => logError(fastify.log, 'Error re-evaluating the post rooms after a link change:', error);
  evictReadersFromPostRoomsTheyLost({ io: fastify.socketIOHandler?.getManager?.()?.getIO(), prisma: fastify.prisma, report }, ids).catch(report);
}

/**
 * Le rôle ou l'état d'un compte vient de changer (#16623, audit du 2026-11-08) : les
 * cercles de l'équipe rangent ses collègues sans lien, au fil (5 min) comme au temps réel
 * (30 s). On oublie les siens et ceux de chaque compte de l'équipe, pour qu'un modérateur
 * rétrogradé ne lise plus, même une minute, les publications Proches et Sang de ses
 * ex-collègues. Une lecture de l'équipe qui échoue oublie au moins le compte lui-même.
 */
export async function forgetTeamCircles(fastify: FastifyInstance, userId: string): Promise<void> {
  const colleagues = await teamAccountIds(fastify.prisma).catch((error: unknown) => {
    logError(fastify.log, 'Error reading the team accounts to forget their circles:', error);
    return [] as readonly string[];
  });
  await forgetFriends(fastify, [...new Set([userId, ...colleagues])]);
}

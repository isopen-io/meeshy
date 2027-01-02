/**
 * Ce qui accompagne, côté cercles, un compte qui change de statut sous la main de l'équipe —
 * rôle retiré, désactivation, suppression : cercles de l'équipe oubliés (#16623), partages hors
 * rituel éteints (#16814), position partagée éteinte (#16987), écoute et batterie effacées chez
 * ceux qui les voyaient (#20805). Extrait de `users.ts`, qui reste sous le budget de taille.
 */
import type { FastifyInstance } from 'fastify';
import type { UserManagementServiceDeps } from '../../services/admin/user-management.service';
import { forgetTeamCircles } from '../../services/relations/relationCaches';
import { revokeTeamSharesOf } from '../../services/relations/teamShareGrant';
import { deviceStateRelaysOf } from '../../services/deviceState/deviceStateRelays';
import { nowPlayingRelayDepsOf } from '../../services/nowPlaying/nowPlayingDeps';
import { endSharedLocationAfter, prepareSharedLocationRefresh } from '../../services/sharedLocation/sharedLocationDeps';
import { accountExitDepsOf, prepareAccountExit } from '../../services/relations/accountExitLive';
import { relationIoOf } from '../../socketio/relationEvents';
import { logWarn } from '../../utils/logger';

type UserDepartureDeps = Pick<UserManagementServiceDeps, 'forgetTeamCircles' | 'revokeTeamShares' | 'endSharedLocation' | 'prepareAccountExit' | 'prepareSharedLocationRefresh'>;

export function userDepartureDepsOf(fastify: FastifyInstance): UserDepartureDeps {
  return {
    forgetTeamCircles: (userId) => forgetTeamCircles(fastify, userId),
    revokeTeamShares: (userId, options) =>
      revokeTeamSharesOf(fastify.prisma, { userId, now: new Date(), formerEmitters: options?.formerEmitters, nowPlaying: nowPlayingRelayDepsOf({ prisma: fastify.prisma, io: relationIoOf(fastify) }),
        ...deviceStateRelaysOf({ prisma: fastify.prisma, io: relationIoOf(fastify) }) }),
    endSharedLocation: (userId) =>
      endSharedLocationAfter({ prisma: fastify.prisma, io: relationIoOf(fastify), report: (error) => logWarn(fastify.log, `[ADMIN] shared location not ended (userId=${userId})`, error) }, userId, { forget: false }),
    prepareAccountExit: (userId) =>
      prepareAccountExit(accountExitDepsOf({ prisma: fastify.prisma, io: relationIoOf(fastify), report: (error) => logWarn(fastify.log, `[ADMIN] listening/battery not cleared (userId=${userId})`, error) }), userId),
    prepareSharedLocationRefresh: (userId) =>
      prepareSharedLocationRefresh({ prisma: fastify.prisma, io: relationIoOf(fastify), report: (error) => logWarn(fastify.log, `[ADMIN] shared location not refreshed (userId=${userId})`, error) }, userId),
  };
}

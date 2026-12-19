/**
 * Adhésion à une communauté : la liste de l'appelant, et les trois transitions
 * qu'il peut déclencher lui-même — rejoindre, quitter, inviter.
 *
 * Séparé de `members.ts`, qui porte les opérations d'ADMINISTRATION sur le
 * membre d'un autre (ajouter, changer de rôle, retirer).
 */
import { FastifyInstance } from 'fastify';
import {
  communityMemberSchema,
  errorResponseSchema
} from '@meeshy/shared/types/api-schemas';
import { UnifiedAuthRequest } from '../../middleware/auth';
import { enhancedLogger } from '../../utils/logger-enhanced.js';
import {
  sendSuccess,
  sendUnauthorized,
  sendForbidden,
  sendNotFound,
  sendConflict,
  sendInternalError,
  sendBadRequest
} from '../../utils/response.js';
import { CommunityRole } from './types';
import { activeMembershipOf, communityTextAsWritten, COMMUNITY_NOT_FOUND, hiddenFromViewer, joinLinkStateFor } from './serialization';
import { communityGuardsItsSalons, exitCommunitySalons } from '../../services/conversations/communitySalonExit';
import { isAddableUser } from './addable-user';
import {
  refuseCommunityAddition,
  spendCommunityAdditionByActor,
  spendCommunityAdditionOfTarget,
} from '../../utils/community-addition-budget';
import { scheduleCommunityMemberBroadcastFrom } from '../../services/community-member-broadcast';
import { closePendingJoinRequests } from '../../services/community-join-request-lifecycle';
import { scheduleCommunityAddedAnnouncement } from '../../services/notifications/community-added';
import { gateCoMemberPresence } from './member-presence';
import { viewerFromRequest } from '../users/presence-gate';
import { CerclesAchievements } from '../../services/achievements/CerclesAchievements';
import { EngagementService } from '../../services/engagement/EngagementService';
import type { CommunityEngagementOptions } from './types';
import { JoinCommunitySchema } from './join-body';
import { clickGeo } from '../tracking-links/click-geo';
import { admitCommunityMember, requestCommunityEntry } from './admission';
import { memberDeparture, memberReturn } from '../../services/community-activity-pair';
import { activeMemberCountsOf, isCommunitySteward, memberPreviewsOf, MEMBER_PREVIEW_LIMIT } from './mine-faces';

const logger = enhancedLogger.child({ module: 'CommunityMembershipRoutes' });

export async function registerMembershipRoutes(
  fastify: FastifyInstance,
  options: CommunityEngagementOptions = {}
) {
  const engagement = options.engagement ?? new EngagementService(fastify.prisma);
  // Route pour obtenir les communautes de l'utilisateur courant
  fastify.get('/communities/mine', {
    onRequest: [fastify.authenticate],
    schema: {
      description: "Returns communities where the authenticated user is a member. Optionally filter by role (comma-separated: admin,moderator,member).",
      tags: ['communities'],
      summary: "Get current user's communities",
      querystring: {
        type: 'object',
        properties: {
          role: {
            type: 'string',
            description: 'Comma-separated list of roles to filter by (admin,moderator,member)'
          }
        }
      },
      response: {
        200: {
          type: 'object',
          properties: {
            success: { type: 'boolean' },
            data: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  name: { type: 'string' },
                  identifier: { type: 'string', nullable: true },
                  avatar: { type: 'string', nullable: true },
                  isPrivate: { type: 'boolean' },
                  role: { type: 'string' },
                  joinLinkPaused: { type: 'boolean', description: 'Whether a steward paused the community entry link (#19661, #20255). The pause instant is served by the detail to stewards only, never here' },
                  isActive: { type: 'boolean', description: 'Always true here: deactivated communities are not listed (#8876). Required by the iOS link card decoder (#19497)' },
                  createdAt: { type: 'string', format: 'date-time' },
                  memberCount: { type: 'integer', description: 'Active members of the community (#19497)' },
                  memberPreviews: {
                    type: 'array',
                    maxItems: MEMBER_PREVIEW_LIMIT,
                    description: 'Steward rows only (admin, moderator): up to three most recent active members, a face and nothing else — no presence, role or contact (#19497)',
                    items: {
                      type: 'object',
                      properties: {
                        id: { type: 'string' },
                        name: { type: 'string' },
                        avatar: { type: 'string', nullable: true }
                      }
                    }
                  }
                }
              }
            }
          }
        },
        401: { description: 'User not authenticated', ...errorResponseSchema },
        500: { description: 'Internal server error', ...errorResponseSchema }
      }
    }
  }, async (request, reply) => {
    try {
      const authContext = (request as unknown as UnifiedAuthRequest).authContext;
      if (!authContext?.isAuthenticated || !authContext.registeredUser) {
        return sendUnauthorized(reply, 'User must be authenticated');
      }

      const userId = authContext.userId;
      const { role } = request.query as { role?: string };

      const roleFilter = role
        ? role.split(',').map(r => r.trim()).filter(r => Object.values(CommunityRole).includes(r as CommunityRole))
        : undefined;

      const memberships = await fastify.prisma.communityMember.findMany({
        where: {
          userId,
          isActive: true,
          // #8876 — « mes communautés » ne montre pas celles que l'administration a désactivées.
          community: { isActive: true },
          ...(roleFilter && roleFilter.length > 0 ? { role: { in: roleFilter } } : {})
        },
        include: {
          community: {
            select: {
              id: true,
              name: true,
              identifier: true,
              avatar: true,
              isPrivate: true,
              joinLinkPausedAt: true,
              isActive: true,
              createdAt: true
            }
          }
        }
      });

      const communityIds = memberships.map(({ community }) => community.id);
      const stewardedIds = memberships.filter(({ role }) => isCommunitySteward(role)).map(({ community }) => community.id);
      const [counts, previews] = await Promise.all([
        activeMemberCountsOf(fastify.prisma, communityIds),
        memberPreviewsOf(fastify.prisma, stewardedIds)
      ]);

      const data = memberships.map(({ community: { joinLinkPausedAt, ...community }, role }) => {
        const faces = previews.get(community.id);
        return {
          ...communityTextAsWritten(community),
          role,
          joinLinkPaused: joinLinkStateFor(joinLinkPausedAt, null).joinLinkPaused,
          memberCount: counts.get(community.id) ?? 0,
          ...(faces ? { memberPreviews: faces } : {})
        };
      });

      return sendSuccess(reply, data);
    } catch (error) {
      logger.error('Error fetching user communities', error as Error);
      return sendInternalError(reply, 'Failed to fetch user communities');
    }
  });

  // Route pour rejoindre une communaute publique
  fastify.post('/communities/:id/join', {
    onRequest: [fastify.authenticate],
    schema: {
      description: 'Join a public community. The authenticated user is added as a member with the "member" role. Private communities cannot be joined directly - use an invite instead; a stranger gets the same 404 as an unknown id (#21978), a member 403. Optional body `{ via: "link" }` records an entry through the community link (#19429). A public community that validates each entry (`requiresJoinApproval`) records a join request instead: a client that sends `{ acceptsPending: true }` gets 202 with the pending request, an older client gets 409 `COMMUNITY_JOIN_PENDING`; a request within 7 days of a refusal gets 403 `COMMUNITY_JOIN_COOLDOWN`; joining `via: "link"` while a steward paused the link gets 403 `COMMUNITY_LINK_PAUSED` (#19661).',
      tags: ['communities'],
      summary: 'Join a public community',
      params: {
        type: 'object',
        required: ['id'],
        properties: {
          id: {
            type: 'string',
            description: 'Community unique ID'
          }
        }
      },
      response: {
        200: {
          description: 'Successfully joined community',
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: communityMemberSchema
          }
        },
        202: {
          description: 'The community validates each entry: a join request is pending (#19429)',
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: {
              type: 'object',
              properties: {
                status: { type: 'string', enum: ['pending'] },
                requestId: { type: 'string' }
              }
            }
          }
        },
        400: {
          description: 'Invalid join body',
          ...errorResponseSchema
        },
        401: {
          description: 'User not authenticated',
          ...errorResponseSchema
        },
        403: {
          description: 'Cannot join private community without an invite',
          ...errorResponseSchema
        },
        404: {
          description: 'Community not found',
          ...errorResponseSchema
        },
        409: {
          description: 'User is already a member of this community',
          ...errorResponseSchema
        },
        500: {
          description: 'Internal server error',
          ...errorResponseSchema
        }
      }
    }
  }, async (request, reply) => {
    try {
      const { id } = request.params as { id: string };

      const authContext = (request as unknown as UnifiedAuthRequest).authContext;
      if (!authContext || !authContext.isAuthenticated || !authContext.registeredUser) {
        return sendUnauthorized(reply, 'User must be authenticated');
      }

      // #19429 — corps FACULTATIF : un ancien client n'en envoie aucun et entre « de lui-même ».
      const parsedBody = JoinCommunitySchema.safeParse(request.body ?? {});
      if (!parsedBody.success) {
        return sendBadRequest(reply, 'Invalid join request', { code: 'INVALID_JOIN_REQUEST' });
      }
      const via = parsedBody.data.via ?? 'self';
      // Le pays seul, depuis l'en-tête du CDN — jamais la ville (même source que les liens de suivi).
      const joinCountry = clickGeo(request).country ?? null;

      const userId = authContext.userId;

      const community = await fastify.prisma.community.findFirst({
        // #8876 — on ne rejoint pas une communauté désactivée par l'administration.
        where: { id, isActive: true },
        select: {
          id: true,
          isPrivate: true,
          createdBy: true,
          requiresJoinApproval: true,
          joinLinkPausedAt: true,
          members: { where: activeMembershipOf(userId), select: { role: true }, take: 1 }
        }
      });

      if (!community) {
        return sendNotFound(reply, COMMUNITY_NOT_FOUND);
      }

      // #21978 — une communauté privée n'existe pas pour un étranger : même réponse qu'un identifiant inventé.
      if (hiddenFromViewer(community, userId)) {
        return sendNotFound(reply, COMMUNITY_NOT_FOUND);
      }

      // Une communauté privée reste sur invitation (#19429) : la validation
      // des entrées n'ouvre pas une porte que l'invitation fermait.
      if (community.isPrivate) {
        return sendForbidden(reply, 'Cannot join a private community without an invite');
      }

      // #19661 — un lien suspendu ne fait plus entrer, ni ne fait demander ; les autres portes restent.
      if (via === 'link' && community.joinLinkPausedAt) {
        return sendForbidden(reply, 'This community link is paused', { code: 'COMMUNITY_LINK_PAUSED' });
      }

      // « Valider chaque entrée » (#19429) : une DEMANDE, jamais une adhésion directe.
      if (community.requiresJoinApproval) {
        const activeMember = await fastify.prisma.communityMember.findFirst({
          where: { communityId: id, userId, isActive: true },
          select: { id: true }
        });
        if (activeMember) {
          return sendConflict(reply, 'You are already a member of this community');
        }
        const outcome = await requestCommunityEntry(fastify, { communityId: id, userId, via, country: joinCountry });
        if (outcome.kind === 'cooldown') {
          return sendForbidden(reply, 'Your last request to join was declined recently', { code: 'COMMUNITY_JOIN_COOLDOWN' });
        }
        // Rétrocompatibilité (#9223) : seul le client qui ANNONCE la demande en
        // attente (`acceptsPending`) reçoit 202 ; un client antérieur décode un
        // membre, et reçoit donc une erreur métier qu'il sait afficher.
        if (!parsedBody.data.acceptsPending) {
          return sendConflict(reply, 'Your request to join is awaiting approval', { code: 'COMMUNITY_JOIN_PENDING' });
        }
        return sendSuccess(reply, { status: 'pending', requestId: outcome.requestId }, { statusCode: 202 });
      }

      const { member, admitted } = await admitCommunityMember(fastify, engagement, {
        communityId: id,
        userId,
        via,
        joinCountry,
        createdBy: community.createdBy
      });
      if (!admitted) {
        return sendConflict(reply, 'You are already a member of this community');
      }

      // Pas de gate ici : le membre rendu est l'APPELANT lui-même, et une
      // préférence de visibilité ne se cache pas à celui qui l'a posée.
      return sendSuccess(reply, member);
    } catch (error) {
      logger.error('Error joining community', error as Error);
      return sendInternalError(reply, 'Failed to join community');
    }
  });

  // Route pour quitter une communaute
  fastify.post('/communities/:id/leave', {
    onRequest: [fastify.authenticate],
    schema: {
      description: 'Leave a community. The authenticated user is removed from the community members. The community creator cannot leave their own community.',
      tags: ['communities'],
      summary: 'Leave a community',
      params: {
        type: 'object',
        required: ['id'],
        properties: {
          id: {
            type: 'string',
            description: 'Community unique ID'
          }
        }
      },
      response: {
        200: {
          description: 'Successfully left community',
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: {
              type: 'object',
              properties: {
                message: { type: 'string', example: 'Successfully left community' }
              }
            }
          }
        },
        401: {
          description: 'User not authenticated',
          ...errorResponseSchema
        },
        403: {
          description: 'Community creator cannot leave their own community',
          ...errorResponseSchema
        },
        404: {
          description: 'Community not found or user is not a member',
          ...errorResponseSchema
        },
        500: {
          description: 'Internal server error',
          ...errorResponseSchema
        }
      }
    }
  }, async (request, reply) => {
    try {
      const { id } = request.params as { id: string };

      const authContext = (request as unknown as UnifiedAuthRequest).authContext;
      if (!authContext || !authContext.isAuthenticated || !authContext.registeredUser) {
        return sendUnauthorized(reply, 'User must be authenticated');
      }

      const userId = authContext.userId;

      const community = await fastify.prisma.community.findFirst({
        where: { id },
        select: { id: true, createdBy: true, isPrivate: true, isActive: true }
      });

      if (!community) {
        return sendNotFound(reply, 'Community not found');
      }

      if (community.createdBy === userId) {
        return sendForbidden(reply, 'Community creator cannot leave their own community. Transfer ownership or delete the community instead.');
      }

      // Aligné sur le départ de conversation (#5760) : `isActive: false` +
      // `leftAt`, jamais une suppression — la ligne reste la trace du départ,
      // et la ré-adhésion la réactive au lieu d'en ouvrir une seconde (voir
      // POST /communities/:id/join et .../invite).
      const activeMembership = await fastify.prisma.communityMember.findFirst({
        where: { communityId: id, userId, isActive: true }
      });

      // #21978 — l'étranger d'une communauté privée lit le refus d'un identifiant inventé, mot pour mot.
      if (!activeMembership) {
        return sendNotFound(reply, community.isPrivate ? COMMUNITY_NOT_FOUND : 'You are not a member of this community');
      }

      const leftAt = new Date();
      await fastify.prisma.communityMember.update({
        where: { id: activeMembership.id },
        data: memberDeparture(leftAt)
      });

      // #16704 — n'être plus membre d'une communauté qui garde ses salons,
      // c'est n'en être plus occupant : sans cette sortie, l'ancien membre
      // continuait de lire ce que la communauté réserve à ses membres.
      if (communityGuardsItsSalons(community)) {
        await exitCommunitySalons(
          { prisma: fastify.prisma, socketIOHandler: fastify.socketIOHandler },
          { communityId: community.id, userId, now: leftAt },
        );
      }

      scheduleCommunityMemberBroadcastFrom(fastify, { kind: 'left', communityId: id, userId, reason: 'left' });

      return sendSuccess(reply, { message: 'Successfully left community' });
    } catch (error) {
      logger.error('Error leaving community', error as Error);
      return sendInternalError(reply, 'Failed to leave community');
    }
  });

  // Route pour inviter un utilisateur a une communaute
  fastify.post('/communities/:id/invite', {
    onRequest: [fastify.authenticate],
    schema: {
      description: 'Invite a user to join a community. For private communities, only admins and moderators can invite. For public communities, any member can invite.',
      tags: ['communities'],
      summary: 'Invite user to community',
      params: {
        type: 'object',
        required: ['id'],
        properties: {
          id: {
            type: 'string',
            description: 'Community unique ID'
          }
        }
      },
      body: {
        type: 'object',
        required: ['userId'],
        properties: {
          userId: {
            type: 'string',
            description: 'User ID to invite'
          }
        }
      },
      response: {
        200: {
          description: 'User successfully invited and added to community',
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: communityMemberSchema
          }
        },
        401: {
          description: 'User not authenticated',
          ...errorResponseSchema
        },
        403: {
          description: 'Insufficient permissions to invite members',
          ...errorResponseSchema
        },
        404: {
          description: 'Community or user not found',
          ...errorResponseSchema
        },
        409: {
          description: 'User is already a member',
          ...errorResponseSchema
        },
        429: {
          description: 'Addition budget exceeded for the actor or the added person (COMMUNITY_ADDITION_BUDGET_EXCEEDED, #19812)',
          ...errorResponseSchema
        },
        500: {
          description: 'Internal server error',
          ...errorResponseSchema
        }
      }
    }
  }, async (request, reply) => {
    try {
      const { id } = request.params as { id: string };
      const { userId: inviteeId } = request.body as { userId: string };

      const authContext = (request as unknown as UnifiedAuthRequest).authContext;
      if (!authContext || !authContext.isAuthenticated || !authContext.registeredUser) {
        return sendUnauthorized(reply, 'User must be authenticated');
      }

      const userId = authContext.userId;

      // #8876 — une communauté DÉSACTIVÉE par l'administration ne reçoit plus personne ni aucun réglage :
      // elle n'existe plus pour ce geste (404), comme pour les lecteurs publics. Quitter, changer un rôle,
      // retirer un membre et supprimer restent ouverts : les propriétaires peuvent la clore.
      const community = await fastify.prisma.community.findFirst({
        where: { id, isActive: true },
        select: {
          id: true,
          isPrivate: true,
          createdBy: true,
          members: {
            where: { userId, isActive: true },
            select: { role: true }
          }
        }
      });

      if (!community) {
        return sendNotFound(reply, 'Community not found');
      }

      // #21978 — une communauté privée n'existe pas pour un étranger : même réponse qu'un identifiant inventé.
      if (hiddenFromViewer(community, userId)) {
        return sendNotFound(reply, COMMUNITY_NOT_FOUND);
      }

      const inviterMember = community.members[0];
      if (!inviterMember) {
        return sendForbidden(reply, 'You must be a member to invite others');
      }

      if (community.isPrivate) {
        const canInvite = inviterMember.role === CommunityRole.ADMIN || inviterMember.role === CommunityRole.MODERATOR;
        if (!canInvite) {
          return sendForbidden(reply, 'Only admins and moderators can invite to private communities');
        }
      }

      // #19812 — chaque tentative autorisée compte, avant la porte : un compte
      // non ajoutable ne se sonde pas gratuitement (`utils/community-addition-budget.ts`).
      const byActor = await spendCommunityAdditionByActor(fastify, userId);
      if (!byActor.allowed) {
        return refuseCommunityAddition(reply, byActor.retryAfter);
      }

      // #6376 — l'invitation AJOUTE la personne, sans son accord : un compte
      // vivant, sans blocage (`isAddableUser`, partagé avec POST …/members).
      if (!(await isAddableUser(fastify.prisma, userId, inviteeId))) {
        return sendNotFound(reply, 'User to invite not found');
      }

      const existingMember = await fastify.prisma.communityMember.findFirst({
        where: { communityId: id, userId: inviteeId }
      });

      if (existingMember?.isActive) {
        return sendConflict(reply, 'User is already a member of this community');
      }

      const ofTarget = await spendCommunityAdditionOfTarget(fastify, inviteeId, userId);
      if (!ofTarget.allowed) {
        return refuseCommunityAddition(reply, ofTarget.retryAfter);
      }

      // Réactivation d'une ligne laissée par un départ (#5760), même règle
      // que POST /communities/:id/join : jamais de seconde ligne pour la
      // même paire, et le rôle repart de MEMBER.
      const member = existingMember
        ? await fastify.prisma.communityMember.update({
            where: { id: existingMember.id },
            data: { ...memberReturn(), joinedAt: new Date(), role: CommunityRole.MEMBER as string, joinedVia: 'invited', joinCountry: null },
            include: {
              user: {
                select: {
                  id: true,
                  username: true,
                  displayName: true,
                  avatar: true,
                  isOnline: true,
                  deactivatedAt: true
                }
              }
            }
          })
        : await fastify.prisma.communityMember.create({
            data: {
              communityId: id,
              userId: inviteeId,
              role: CommunityRole.MEMBER as string,
              joinedVia: 'invited'
            },
            include: {
              user: {
                select: {
                  id: true,
                  username: true,
                  displayName: true,
                  avatar: true,
                  isOnline: true,
                  deactivatedAt: true
                }
              }
            }
          });

      scheduleCommunityAddedAnnouncement(fastify.prisma, { communityId: id, actorId: userId, recipientIds: [inviteeId] });
      scheduleCommunityMemberBroadcastFrom(fastify, { kind: 'joined', communityId: id, userId: inviteeId, role: 'member', via: 'invited' });
      await closePendingJoinRequests(fastify.prisma, { communityId: id, userIds: [inviteeId], decidedBy: userId });

      // Le succès revient à l'INVITÉ, pas à celui qui invite : c'est lui qui
      // rejoint le cercle (#5759).
      void new CerclesAchievements(fastify.prisma).recordEvent({
        kind: 'community.join',
        userId: inviteeId,
        communityId: id,
      }).catch(() => undefined);

      // Critère STRICT avec le viewer réel (l'inviteur) — être membre de la
      // même communauté que l'invité ne vaut plus d'accès à sa présence.
      return sendSuccess(reply, await gateCoMemberPresence(fastify.prisma, viewerFromRequest(request), member));
    } catch (error) {
      logger.error('Error inviting to community', error as Error);
      return sendInternalError(reply, 'Failed to invite user to community');
    }
  });
}

/**
 * Member management routes for communities
 */
import { FastifyInstance } from 'fastify';
import { enhancedLogger } from '../../utils/logger-enhanced.js';
import {
  sendSuccess,
  sendUnauthorized,
  sendForbidden,
  sendNotFound,
  sendInternalError,
  sendPaginatedSuccess
} from '../../utils/response.js';
import { getPresenceVisibilityService } from '../../services/PresenceVisibilityService';
import { applyPresenceVisibilityAsOffline } from '@meeshy/shared/utils/presence-visibility';
import { viewerFromRequest } from '../users/presence-gate';
import { gateCoMemberPresence, type MemberUser } from './member-presence';
import { isAddableUser } from './addable-user';
import {
  refuseCommunityAddition,
  spendCommunityAdditionByActor,
  spendCommunityAdditionOfTargetsUndoable,
} from '../../utils/community-addition-budget';
import { scheduleCommunityMemberBroadcastFrom, communityMemberRoleOf } from '../../services/community-member-broadcast';
import { closePendingJoinRequests } from '../../services/community-join-request-lifecycle';
import { scheduleCommunityAddedAnnouncement } from '../../services/notifications/community-added';
import { communityGuardsItsSalons, exitCommunitySalons } from '../../services/conversations/communitySalonExit';
import { AVATAR_RING_COLUMN, servedPerson } from '../../services/appearance/authorProfileDecor';

const logger = enhancedLogger.child({ module: 'CommunityMembersRoutes' });
import {
  communityMemberSchema,
  communityStewardMemberSchema,
  errorResponseSchema
} from '@meeshy/shared/types/api-schemas';
import {
  AddMemberSchema,
  UpdateMemberRoleSchema,
  CommunityRole
} from './types';
import { validatePagination } from '../../utils/pagination';
import { activeMembershipOf, COMMUNITY_NOT_FOUND, hiddenFromViewer } from './serialization';
import { isCommunitySteward } from '../../services/community-entries';
import { UnifiedAuthRequest } from '../../middleware/auth';
import { memberDeparture } from '../../services/community-activity-pair';
import { readMemberRow, writeMemberEntry } from '../../services/community-member-entry';
import { activeMembers, communityIsOpen, memberIsActive, openCommunities, servedMember } from '../../services/community-activity-reads';

/** #6375 — le créateur garde la main : ni rétrogradé ni retiré par un administrateur. */
const CREATOR_PROTECTED = 'COMMUNITY_CREATOR_PROTECTED';

export async function registerMemberRoutes(fastify: FastifyInstance) {
  // Route pour obtenir les membres d'une communaute
  fastify.get('/communities/:id/members', {
    onRequest: [fastify.authenticate],
    schema: {
      description: 'Retrieve all members of a community with pagination. Access is restricted to community members for private communities. Returns user details including online status and role.',
      tags: ['communities'],
      summary: 'Get community members',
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
      querystring: {
        type: 'object',
        properties: {
          offset: {
            type: 'string',
            description: 'Number of items to skip for pagination',
            default: '0',
            pattern: '^[0-9]+$'
          },
          limit: {
            type: 'string',
            description: 'Maximum number of items to return (max 100)',
            default: '20',
            pattern: '^[0-9]+$'
          },
          order: {
            type: 'string',
            enum: ['asc', 'desc'],
            default: 'asc',
            description: 'Order by join date: asc (oldest first, default) or desc (most recent first, #19429)'
          }
        }
      },
      response: {
        200: {
          description: 'Successfully retrieved community members',
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: {
              type: 'array',
              items: communityStewardMemberSchema
            },
            pagination: {
              type: 'object',
              properties: {
                total: { type: 'number' },
                limit: { type: 'number' },
                offset: { type: 'number' },
                hasMore: { type: 'boolean' }
              }
            }
          }
        },
        401: {
          description: 'User not authenticated',
          ...errorResponseSchema
        },
        403: {
          description: 'Access denied - user is not a member of this private community',
          ...errorResponseSchema
        },
        404: {
          description: 'Community not found',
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

      // Utiliser le nouveau systeme d'authentification unifie
      const authContext = (request as unknown as UnifiedAuthRequest).authContext;
      if (!authContext || !authContext.isAuthenticated || !authContext.registeredUser) {
        return sendUnauthorized(reply, 'User must be authenticated');
      }

      const userId = authContext.userId;

      // Verifier l'acces a la communaute
      // #8876 — communauté désactivée par l'administration : 404, comme pour les lecteurs publics.
const community = await fastify.prisma.community.findFirst({
        where: { id, ...openCommunities },
        select: {
          createdBy: true,
          isPrivate: true,
          // #21978 — la seule ligne ACTIVE du lecteur : la garde ne charge jamais toute la communauté.
          members: { where: activeMembershipOf(userId), select: { userId: true, role: true }, take: 1 }
        }
      });

      if (!community) {
        return sendNotFound(reply, 'Community not found');
      }

      // #21978 — une communauté privée n'existe pas pour un étranger : même réponse qu'un identifiant inventé.
      if (hiddenFromViewer(community, userId)) {
        return sendNotFound(reply, COMMUNITY_NOT_FOUND);
      }

      // #19429 — la source et le pays d'une entrée ne partent qu'à qui anime ou modère la communauté.
      const seesEntries = isCommunitySteward(community, userId);

      /* istanbul ignore next -- AJV `default: '0'`/`default: '20'` on the querystring schema always fill these before the handler runs */
      const { offset = '0', limit = '20', order = 'asc' } = request.query as { offset?: string; limit?: string; order?: 'asc' | 'desc' };
      const { offset: offsetNum, limit: limitNum } = validatePagination(offset, limit);

      const [members, totalCount] = await Promise.all([
        fastify.prisma.communityMember.findMany({
          where: { communityId: id, ...activeMembers },
          include: {
            user: {
              select: {
                id: true,
                username: true,
                displayName: true,
                avatar: true,
                isOnline: true,
                lastActiveAt: true,
                // #10945 — le contour équipé, résolu en `profileDecor` à la sortie.
                ...AVATAR_RING_COLUMN
              }
            }
          },
          orderBy: { joinedAt: order === 'desc' ? 'desc' : 'asc' },
          skip: offsetNum,
          take: limitNum
        }),
        fastify.prisma.communityMember.count({ where: { communityId: id, ...activeMembers } })
      ]);

      // Critère STRICT, quel que soit le statut de membre du lecteur. La
      // co-appartenance à la communauté ne vaut plus d'accès à la présence
      // (directive produit 2026-08-25) : seuls soi-même, un admin global, ou
      // un ami accepté (selon SES préférences) voient `isOnline`/`lastActiveAt`
      // d'un membre — le contrôle d'accès ci-dessus (`hasAccess`) referme
      // seulement la LISTE elle-même sur les communautés privées, il ne
      // gouverne plus la présence des lignes qu'elle rend.
      //
      // `userMinimalSchema` ne déclare pas `lastActiveAt` : ce champ ne sort
      // d'aucune de ces réponses, mais le gate le couvre pour le jour où il y
      // serait déclaré.
      const memberUserIds = members
        .map((m: { user?: MemberUser | null }) => m.user?.id)
        .filter((uid: string | undefined): uid is string => !!uid);

      const presenceVis = await getPresenceVisibilityService(fastify.prisma).resolveForTargets(
        viewerFromRequest(request),
        memberUserIds,
      );

      const gatedMembers = members
        .map((m) => ({ ...servedMember(m), ...(seesEntries ? {} : { joinedVia: null, joinCountry: null }) }))
        .map((m: { user?: MemberUser | null }) =>
          m.user
            ? { ...m, user: servedPerson(applyPresenceVisibilityAsOffline(m.user, presenceVis.get(m.user.id))) }
            : m
        );

      return sendPaginatedSuccess(reply, gatedMembers, {
        total: totalCount,
        limit: limitNum,
        offset: offsetNum,
        hasMore: offsetNum + members.length < totalCount
      });
    } catch (error) {
      logger.error('Error fetching community members', error as Error);
      return sendInternalError(reply, 'Failed to fetch community members');
    }
  });

  // Route pour ajouter un membre a la communaute
  fastify.post('/communities/:id/members', {
    onRequest: [fastify.authenticate],
    schema: {
      description: 'Add a new member to a community. Only community admins can add members. The member is assigned the specified role (defaults to "member").',
      tags: ['communities'],
      summary: 'Add a member to community',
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
            description: 'User ID to add as member'
          },
          role: {
            type: 'string',
            enum: ['admin', 'moderator', 'member'],
            default: 'member',
            description: 'Role to assign to the new member'
          }
        }
      },
      response: {
        200: {
          description: 'Member successfully added',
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
          description: 'Access denied - only community admins can add members',
          ...errorResponseSchema
        },
        404: {
          description: 'Community or user not found',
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
      const validatedData = AddMemberSchema.parse(request.body);

      // Utiliser le nouveau systeme d'authentification unifie
      const authContext = (request as unknown as UnifiedAuthRequest).authContext;
      if (!authContext || !authContext.isAuthenticated || !authContext.registeredUser) {
        return sendUnauthorized(reply, 'User must be authenticated');
      }

      const userId = authContext.userId;

      // Verifier que la communaute existe et que l'utilisateur est admin
      // #8876 — communauté désactivée par l'administration : 404, comme pour les lecteurs publics.
const community = await fastify.prisma.community.findFirst({
        where: { id, ...openCommunities },
        select: {
          createdBy: true,
          isPrivate: true,
          members: {
            where: { userId, ...activeMembers },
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

      // Verifier que l'utilisateur est admin (ou createur)
      const userMember = community.members[0];
      const isAdmin = userMember && userMember.role === CommunityRole.ADMIN;

      if (!isAdmin) {
        return sendForbidden(reply, 'Only community admins can add members');
      }

      // #19812 — même budget que POST …/invite, débité avant la porte.
      const byActor = await spendCommunityAdditionByActor(fastify, userId);
      if (!byActor.allowed) {
        return refuseCommunityAddition(reply, byActor.retryAfter);
      }

      // #6376 — un compte vivant, sans blocage : la règle de POST …/invite (`isAddableUser`).
      if (!(await isAddableUser(fastify.prisma, userId, validatedData.userId))) {
        return sendNotFound(reply, 'User to add not found');
      }

      // Verifier si le membre existe deja
      const added = { communityId: id, userId: validatedData.userId };
      const existingMember = await readMemberRow(fastify.prisma, added);

      const alreadyIn = existingMember !== null && memberIsActive(existingMember);
      const ofTarget = alreadyIn
        ? null
        : await spendCommunityAdditionOfTargetsUndoable(fastify, [validatedData.userId], userId);
      if (ofTarget && !ofTarget.verdict.allowed) {
        return refuseCommunityAddition(reply, ofTarget.verdict.retryAfter);
      }

      // Une ligne laissée par un départ (#5760) se RÉACTIVE avec le rôle demandé, et deux ajouts
      // simultanés n'en font qu'une — même règle que POST .../join et .../invite.
      const { member, entered } = alreadyIn
        ? { member: existingMember, entered: false }
        : await writeMemberEntry(fastify.prisma, added, existingMember, {
            /* istanbul ignore next -- AddMemberSchema's `role` is `.optional().default(CommunityRole.MEMBER)`, so Zod's own parse() already guarantees a defined value here */
            role: (validatedData.role || CommunityRole.MEMBER) as string,
            joinedVia: 'invited',
            joinCountry: null
          });

      if (entered) {
        scheduleCommunityAddedAnnouncement(fastify.prisma, { communityId: id, actorId: userId, recipientIds: [validatedData.userId] });
        scheduleCommunityMemberBroadcastFrom(fastify, {
          kind: 'joined', communityId: id, userId: validatedData.userId, role: communityMemberRoleOf(member.role), via: 'invited',
        });
        await closePendingJoinRequests(fastify.prisma, { communityId: id, userIds: [validatedData.userId], decidedBy: userId });
      } else {
        await ofTarget?.rendre();
      }

      // Critère STRICT avec le viewer réel (l'admin qui vient d'ajouter le
      // membre) — la co-appartenance qu'ils viennent de créer ne vaut aucun
      // accès à la présence.
      return sendSuccess(reply, await gateCoMemberPresence(fastify.prisma, viewerFromRequest(request), servedMember(member)));
    } catch (error) {
      logger.error('Error adding community member', error as Error);
      return sendInternalError(reply, 'Failed to add community member');
    }
  });

  // Route pour mettre a jour le role d'un membre
  fastify.patch('/communities/:id/members/:memberId/role', {
    onRequest: [fastify.authenticate],
    schema: {
      description: 'Update the role of a community member. Only community admins can update member roles.',
      tags: ['communities'],
      summary: 'Update member role',
      params: {
        type: 'object',
        required: ['id', 'memberId'],
        properties: {
          id: {
            type: 'string',
            description: 'Community unique ID'
          },
          memberId: {
            type: 'string',
            description: 'Member unique ID'
          }
        }
      },
      body: {
        type: 'object',
        required: ['role'],
        properties: {
          role: {
            type: 'string',
            enum: ['admin', 'moderator', 'member'],
            description: 'New role for the member'
          }
        }
      },
      response: {
        200: {
          description: 'Member role successfully updated',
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
          description: 'Access denied - only community admins can update member roles',
          ...errorResponseSchema
        },
        404: {
          description: 'Community or member not found',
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
      const { id, memberId } = request.params as { id: string; memberId: string };
      const validatedData = UpdateMemberRoleSchema.parse(request.body);

      // Utiliser le nouveau systeme d'authentification unifie
      const authContext = (request as unknown as UnifiedAuthRequest).authContext;
      if (!authContext || !authContext.isAuthenticated || !authContext.registeredUser) {
        return sendUnauthorized(reply, 'User must be authenticated');
      }

      const userId = authContext.userId;

      // #6375 — une communauté désactivée (#8876) ne se gère plus : 404,
      // comme pour tous ses lecteurs.
      const community = await fastify.prisma.community.findFirst({
        where: { id, ...openCommunities },
        select: {
          createdBy: true,
          isPrivate: true,
          members: {
            where: activeMembershipOf(userId),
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

      // Verifier que l'utilisateur est admin
      const userMember = community.members[0];
      const isAdmin = userMember && userMember.role === CommunityRole.ADMIN;

      if (!isAdmin) {
        return sendForbidden(reply, 'Only community admins can update member roles');
      }

      // Mettre a jour le role du membre.
      //
      // `communityId` BORNE la ligne a la communaute du chemin (#4142). Sans
      // lui, la garde d'admin ci-dessus porte sur la communaute `:id` pendant
      // que l'ecriture porte sur `CommunityMember.id`, qui est GLOBAL : un
      // administrateur de A promouvait un membre de B en connaissant son
      // identifiant de ligne. La decision d'autorisation et la ligne ecrite
      // doivent designer la meme communaute.
      // #6375 — seule une ligne ACTIVE se gère, et jamais celle du créateur :
      // ses droits viennent de `createdBy`, qu'aucun rôle ne lui retire. Les
      // deux bornes vivent dans le `where` de l'écriture : aucune lecture
      // préalable ne peut se périmer avant elle.
      const updatedMember = await fastify.prisma.communityMember.update({
        // Rendre le rôle d'administrateur au créateur reste permis : une ligne
        // rétrogradée avant cette garde doit pouvoir être réparée.
        where: {
          id: memberId,
          communityId: id,
          ...activeMembers,
          ...(validatedData.role === CommunityRole.ADMIN ? {} : { userId: { not: community.createdBy } })
        },
        data: { role: validatedData.role as string },
        include: {
          user: {
            select: {
              id: true,
              username: true,
              displayName: true,
              avatar: true
            }
          }
        }
      }).catch((error: unknown) => {
        // P2025 = aucune ligne ne satisfait le `where`. Ici cela veut dire
        // « ce membre n'appartient pas a cette communaute » — un 404, jamais un
        // 403 : repondre « interdit » confirmerait que la ligne existe
        // AILLEURS, ce que l'appelant n'a pas le droit d'apprendre.
        if ((error as { code?: string }).code === 'P2025') return null;
        throw error;
      });

      if (!updatedMember) {
        // Le seul 403 : la ligne active du créateur, DANS cette communauté —
        // l'appelant, administrateur, la voit déjà dans la liste.
        const creatorRow = await fastify.prisma.communityMember.findFirst({
          where: { id: memberId, communityId: id, ...activeMembershipOf(community.createdBy) },
          select: { id: true }
        });
        if (creatorRow) {
          return sendForbidden(reply, 'The community creator keeps their role', { code: CREATOR_PROTECTED });
        }
      }

      if (!updatedMember) {
        return sendNotFound(reply, 'Member not found in this community');
      }

      // Une paire dédoublée par une course d'avant garderait son ancien rôle sur l'autre ligne active.
      await fastify.prisma.communityMember.updateMany({
        where: { communityId: id, ...activeMembershipOf(updatedMember.userId), id: { not: updatedMember.id } },
        data: { role: validatedData.role as string }
      });

      scheduleCommunityMemberBroadcastFrom(fastify, {
        kind: 'role-updated', communityId: id, userId: updatedMember.userId, role: communityMemberRoleOf(updatedMember.role),
      });

      return sendSuccess(reply, servedMember(updatedMember));
    } catch (error) {
      logger.error('Error updating member role', error as Error);
      return sendInternalError(reply, 'Failed to update member role');
    }
  });

  // Route pour retirer un membre de la communaute
  fastify.delete('/communities/:id/members/:memberId', {
    onRequest: [fastify.authenticate],
    schema: {
      description: 'Remove a member from a community. Only community admins can remove members.',
      tags: ['communities'],
      summary: 'Remove a member from community',
      params: {
        type: 'object',
        required: ['id', 'memberId'],
        properties: {
          id: {
            type: 'string',
            description: 'Community unique ID'
          },
          memberId: {
            type: 'string',
            description: 'User ID of the member to remove'
          }
        }
      },
      response: {
        200: {
          description: 'Member successfully removed',
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: {
              type: 'object',
              properties: {
                message: { type: 'string', example: 'Member removed successfully' }
              }
            }
          }
        },
        401: {
          description: 'User not authenticated',
          ...errorResponseSchema
        },
        403: {
          description: 'Access denied - only community admins can remove members',
          ...errorResponseSchema
        },
        404: {
          description: 'Community not found',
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
      const { id, memberId } = request.params as { id: string; memberId: string };

      // Utiliser le nouveau systeme d'authentification unifie
      const authContext = (request as unknown as UnifiedAuthRequest).authContext;
      if (!authContext || !authContext.isAuthenticated || !authContext.registeredUser) {
        return sendUnauthorized(reply, 'User must be authenticated');
      }

      const userId = authContext.userId;

      // #6375 — une communauté désactivée (#8876) ne se gère plus : 404,
      // comme pour tous ses lecteurs.
      const community = await fastify.prisma.community.findFirst({
        where: { id, ...openCommunities },
        select: {
          createdBy: true,
          isPrivate: true,
          deletedAt: true,
          members: {
            where: activeMembershipOf(userId),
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

      // Verifier que l'utilisateur est admin
      const userMember = community.members[0];
      const isAdmin = userMember && userMember.role === CommunityRole.ADMIN;

      if (!isAdmin) {
        return sendForbidden(reply, 'Only community admins can remove members');
      }

      // Aligné sur le départ volontaire (#5760) : `isActive: false` + `leftAt`,
      // jamais une suppression — la ligne reste la trace du retrait, et la
      // ré-adhésion (POST .../join, .../invite, .../members) la réactive au
      // lieu d'en ouvrir une seconde (#5800).
      if (memberId === community.createdBy) {
        return sendForbidden(reply, 'The community creator cannot be removed', { code: CREATOR_PROTECTED });
      }

      // Toutes les lignes actives de la paire : l'appartenance se lit sur l'existence d'UNE seule.
      const leftAt = new Date();
      const { count: departed } = await fastify.prisma.communityMember.updateMany({
        where: { communityId: id, ...activeMembershipOf(memberId) },
        data: memberDeparture(leftAt)
      });

      if (departed === 0) {
        return sendNotFound(reply, 'Member not found in this community');
      }

      // #16704 — retiré d'une communauté qui garde ses salons, on ne les lit plus.
      if (communityGuardsItsSalons({ isPrivate: community.isPrivate, isActive: communityIsOpen(community) })) {
        await exitCommunitySalons(
          { prisma: fastify.prisma, socketIOHandler: fastify.socketIOHandler },
          { communityId: id, userId: memberId, now: leftAt },
        );
      }

      scheduleCommunityMemberBroadcastFrom(fastify, { kind: 'left', communityId: id, userId: memberId, reason: 'removed' });

      return sendSuccess(reply, { message: 'Member removed successfully' });
    } catch (error) {
      logger.error('Error removing community member', error as Error);
      return sendInternalError(reply, 'Failed to remove community member');
    }
  });
}

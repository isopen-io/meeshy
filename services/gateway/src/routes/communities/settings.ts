/**
 * Settings and modification routes for communities
 */
import { FastifyInstance } from 'fastify';
import {
  communitySchema,
  updateCommunityRequestSchema,
  errorResponseSchema
} from '@meeshy/shared/types/api-schemas';
import {
  UpdateCommunitySchema,
  generateIdentifier
} from './types';
import { UnifiedAuthRequest } from '../../middleware/auth';
import { enhancedLogger } from '../../utils/logger-enhanced.js';
import { sendSuccess, sendBadRequest, sendUnauthorized, sendNotFound, sendForbidden, sendConflict, sendInternalError } from '../../utils/response.js';
import { SecuritySanitizer } from '../../utils/sanitize.js';
import { identityImagesAreCallers, IDENTITY_IMAGE_NOT_OWNED } from '../../services/attachments/identityImageOwnership';
import { activeMembershipOf, COMMUNITY_ACTIVE_COUNTS, COMMUNITY_NOT_FOUND, flattenCommunityCounts, hiddenFromViewer } from './serialization';
import { admitSalonOccupantsUnderBudget, closeSalonsAfterSwitch, isBecomingPrivate } from '../../services/conversations/communitySalonAdoption';
import { spendCommunityEntrantsSparingSaturated } from '../../services/conversations/communitySalonAdmissionBudget';
import { communityAdditionTooManySchema, refuseCommunityAddition } from '../../utils/community-addition-budget';
import { scheduleCommunityUpdatedBroadcastFrom } from '../../services/community-updated-broadcast';
import { communityMemberAnnouncerFrom } from '../../services/community-member-broadcast';
import { readCommunityDeletedAudience, scheduleCommunityDeletedBroadcastFrom, servedCommunityDeletedAudience } from '../../services/community-deleted-broadcast';
import { openCommunities } from '../../services/community-activity-reads';

const logger = enhancedLogger.child({ module: 'CommunitySettingsRoutes' });

export async function registerSettingsRoutes(fastify: FastifyInstance) {
  // Route pour mettre a jour une communaute
  fastify.put('/communities/:id', {
    onRequest: [fastify.authenticate],
    schema: {
      description: 'Update a community. Only the community creator can update community details. All fields are optional. If a new identifier is provided, it will be validated for uniqueness.',
      tags: ['communities'],
      summary: 'Update a community',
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
      body: updateCommunityRequestSchema,
      response: {
        200: {
          description: 'Community successfully updated',
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: communitySchema
          }
        },
        401: {
          description: 'User not authenticated',
          ...errorResponseSchema
        },
        403: {
          description: 'Access denied - only the community creator can update the community',
          ...errorResponseSchema
        },
        400: {
          description: 'Invalid community fields',
          ...errorResponseSchema
        },
        404: {
          description: 'Community not found',
          ...errorResponseSchema
        },
        409: {
          description: 'New identifier already exists, or more salon occupants than one gesture may add (COMMUNITY_ADDITION_TOO_MANY_ENTRANTS, #20704)',
          ...communityAdditionTooManySchema
        },
        429: {
          description: 'Too many people added to communities without their consent (becoming private admits the salon occupants)',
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
      const parsed = UpdateCommunitySchema.safeParse(request.body);
      if (!parsed.success) {
        return sendBadRequest(reply, 'Invalid community', { code: 'INVALID_COMMUNITY' });
      }
      const validatedData = parsed.data;

      // Utiliser le nouveau systeme d'authentification unifie
      const authContext = (request as unknown as UnifiedAuthRequest).authContext;
      if (!authContext || !authContext.isAuthenticated || !authContext.registeredUser) {
        return sendUnauthorized(reply, 'User must be authenticated');
      }

      const userId = authContext.userId;

      // Verifier que l'utilisateur est le createur de la communaute
      // #8876 — communauté désactivée par l'administration : 404, comme pour les lecteurs publics.
      const community = await fastify.prisma.community.findFirst({
        where: { id, ...openCommunities },
        select: {
          createdBy: true,
          identifier: true,
          isPrivate: true,
          avatar: true,
          banner: true,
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

      if (community.createdBy !== userId) {
        return sendForbidden(reply, 'Only community creator can update community', { code: 'COMMUNITY_CREATOR_ONLY' });
      }

      const ownsImages = await identityImagesAreCallers(fastify.prisma, {
        userId,
        images: [
          { reference: validatedData.avatar, current: community.avatar },
          { reference: validatedData.banner, current: community.banner },
        ],
      });
      if (!ownsImages) {
        return sendBadRequest(reply, 'Invalid community', { code: IDENTITY_IMAGE_NOT_OWNED });
      }

      // Preparer les donnees de mise a jour
      const updateData: any = {
        name: validatedData.name !== undefined ? SecuritySanitizer.sanitizePlainText(validatedData.name) : undefined,
        description: validatedData.description !== undefined ? SecuritySanitizer.sanitizePlainText(validatedData.description) : undefined,
        avatar: validatedData.avatar,
        banner: validatedData.banner,
        isPrivate: validatedData.isPrivate,
        requiresJoinApproval: validatedData.requiresJoinApproval
      };

      // Gerer l'identifier si fourni
      if (validatedData.identifier !== undefined) {
        const newIdentifier = generateIdentifier(validatedData.name || '', validatedData.identifier);

        // Verifier que le nouvel identifier est unique (sauf si c'est le meme)
        if (newIdentifier !== community.identifier) {
          const existingCommunity = await fastify.prisma.community.findUnique({
            where: { identifier: newIdentifier }
          });

          if (existingCommunity) {
            return sendConflict(reply, `A community with identifier "${newIdentifier}" already exists`, { code: 'COMMUNITY_IDENTIFIER_TAKEN' });
          }
        }

        updateData.identifier = newIdentifier;
      }

      // #16723 — passer en privée fait entrer les occupants des salons AVANT la
      // bascule ; ceux qui ne peuvent pas entrer en sortent APRÈS.
      const closesSalons = isBecomingPrivate({ before: community.isPrivate, requested: validatedData.isPrivate });
      // #20694 — les faire entrer, c'est les ajouter sans leur accord : le créateur paie le budget de #19812.
      // #20705 — une cible au quota plein n'entre pas (et sort des salons) ; elle ne bloque plus la bascule.
      const spend = (entrants: readonly string[]) => spendCommunityEntrantsSparingSaturated(fastify, userId, entrants);
      const occupants = closesSalons
        ? await admitSalonOccupantsUnderBudget(
            fastify.prisma,
            { communityId: id, createdBy: community.createdBy },
            communityMemberAnnouncerFrom(fastify),
            spend,
          )
        : null;
      if (occupants?.kind === 'refused') return refuseCommunityAddition(reply, occupants.verdict);
      const outsiders = occupants?.outsiders ?? [];

      const updatedCommunity = await fastify.prisma.community.update({
        where: { id },
        data: updateData,
        include: {
          creator: {
            select: {
              id: true,
              username: true,
              displayName: true,
              avatar: true
            }
          },
          _count: { select: COMMUNITY_ACTIVE_COUNTS }
        }
      });
      if (closesSalons) {
        await closeSalonsAfterSwitch(
          { prisma: fastify.prisma, socketIOHandler: fastify.socketIOHandler, announce: communityMemberAnnouncerFrom(fastify) },
          { communityId: id, createdBy: community.createdBy, outsiders, now: new Date(), spend },
        );
      }
      scheduleCommunityUpdatedBroadcastFrom(fastify, { communityId: id });

      return sendSuccess(reply, flattenCommunityCounts(updatedCommunity));
    } catch (error) {
      logger.error('Error updating community', error as Error);
      sendInternalError(reply, 'Failed to update community');
    }
  });

  // Route pour supprimer une communaute
  fastify.delete('/communities/:id', {
    onRequest: [fastify.authenticate],
    schema: {
      description: 'Delete a community permanently. Only the community creator can delete the community. Members, member preferences and shares are removed; its conversations are detached (kept, no longer in the community).',
      tags: ['communities'],
      summary: 'Delete a community',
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
          description: 'Community successfully deleted',
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: {
              type: 'object',
              properties: {
                message: { type: 'string', example: 'Community deleted successfully' }
              }
            }
          }
        },
        401: {
          description: 'User not authenticated',
          ...errorResponseSchema
        },
        403: {
          description: 'Access denied - only the community creator can delete the community',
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

      // #6377 — une communauté désactivée par l'administration n'existe plus
      // pour son créateur (#8876) : la supprimer effacerait ce que l'équipe a retenu.
      const community = await fastify.prisma.community.findFirst({
        where: { id, ...openCommunities },
        select: {
          createdBy: true,
          isPrivate: true,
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

      if (community.createdBy !== userId) {
        return sendForbidden(reply, 'Only community creator can delete community', { code: 'COMMUNITY_CREATOR_ONLY' });
      }

      // #19590 — l'audience se lit AVANT : la transaction efface les appartenances.
      // #23643 — et quand la lecture ÉCHOUE, elle le dit : un `[]` se confondait
      // avec celui d'une communauté déjà inactive, et la diffusion n'atteignait
      // alors PERSONNE. La suppression n'est pas refusée pour autant (l'annonce
      // est une commodité de vivacité, la lecture suivante d'un membre est
      // autoritative) ; on sert le créateur, le seul destinataire qu'on nomme
      // sans lecture, et ses autres appareils cessent de garder le fantôme.
      const audience = servedCommunityDeletedAudience(
        await readCommunityDeletedAudience(fastify.prisma, id),
        community.createdBy,
      );

      await fastify.prisma.$transaction([
        fastify.prisma.conversation.updateMany({ where: { communityId: id }, data: { communityId: null } }),
        fastify.prisma.communityMember.deleteMany({ where: { communityId: id } }),
        fastify.prisma.userCommunityPreferences.deleteMany({ where: { communityId: id } }),
        fastify.prisma.conversationShare.deleteMany({ where: { communityId: id } }),
        fastify.prisma.communityJoinRequest.deleteMany({ where: { communityId: id } }),
        fastify.prisma.community.delete({ where: { id } })
      ]);

      scheduleCommunityDeletedBroadcastFrom(fastify, { communityId: id, reason: 'deleted', audience });

      return sendSuccess(reply, { message: 'Community deleted successfully' });
    } catch (error) {
      logger.error('Error deleting community', error as Error);
      sendInternalError(reply, 'Failed to delete community');
    }
  });
}

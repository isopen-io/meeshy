/**
 * Core CRUD routes for communities
 */
import { FastifyInstance } from 'fastify';
import {
  communitySchema,
  createCommunityRequestSchema,
  errorResponseSchema
} from '@meeshy/shared/types/api-schemas';
import { viewerFromRequest } from '../users/presence-gate';
import { conversationActiveMemberCountSelect } from '../conversations/utils/active-member-count';
import { gateConversationParticipantsPresence } from './member-presence';
import {
  CreateCommunitySchema,
  CommunityRole,
  generateIdentifier
} from './types';
import { validatePagination } from '../../utils/pagination';
import { UnifiedAuthRequest } from '../../middleware/auth';
import { enhancedLogger } from '../../utils/logger-enhanced.js';
import { sendSuccess, sendBadRequest, sendInternalError, sendNotFound, sendUnauthorized, sendForbidden, sendConflict, sendPaginatedSuccess } from '../../utils/response';
import { PARTICIPATION_VIVANTE, participationEstVivante, refuserCommeIntrouvable } from '../conversations/utils/access-control';
import { SecuritySanitizer } from '../../utils/sanitize.js';
import { identityImageIsCallers, IDENTITY_IMAGE_NOT_OWNED } from '../../services/attachments/identityImageOwnership';
import { countOnlineMembers } from '../../services/community-online-count';
import { activeCommunityIdsOf } from '../../services/community-memberships';
import { PrivacyPreferencesService } from '../../services/PrivacyPreferencesService';
import { viewerJoinRequestState, viewerJoinRetryAt } from './join-request-state';
import { scheduleCommunityJoinRequestedFrom } from '../../services/community-join-request-broadcast';
import { activeMembershipOf, COMMUNITY_ACTIVE_COUNTS, communityConversationSchema, communityDetailInclude, communityForViewer, COMMUNITY_NOT_FOUND, flattenCommunityCounts, hiddenFromViewer } from './serialization';
import { hasMinimumMemberRole, MemberRole } from '@meeshy/shared/types/role-types';
import { isValidObjectId } from '@meeshy/shared/utils/object-id';
import { CerclesAchievements } from '../../services/achievements/CerclesAchievements';
import { EngagementService } from '../../services/engagement/EngagementService';
import type { CommunityEngagementOptions } from './types';
import { applyCommunityAdmission, planCommunityAdmission } from '../../services/conversations/communityMembershipSync';
import { communityMemberAnnouncerFrom } from '../../services/community-member-broadcast';
import { newMemberRefusal } from '../../services/conversations/newMemberAdmission';
import { givenBackOnFailure, spendCommunitySalonAdmissionUndoable } from '../../services/conversations/communitySalonAdmissionBudget';
import { communityAdditionTooManySchema, refuseCommunityAddition } from '../../utils/community-addition-budget';
import { COMMUNITY_CREATION_RATE, COMMUNITY_IDENTIFIER_PROBE_RATE, communityIdentifierRateLimit } from './identifier-rate-limit';
import { openCommunities } from '../../services/community-activity-reads';

const logger = enhancedLogger.child({ module: 'CommunitiesCoreRoutes' });

// #4165 — plafond de la relation `participants` chargée PAR conversation sur
// `GET /communities/:id/conversations`. Aligné sur le plafond de
// `validatePagination` (≤ 100) : au-delà, `GET /conversations/:id/participants`
// (déjà paginée) reste le chemin pour la liste exhaustive d'UNE conversation.
const COMMUNITY_CONVERSATION_PARTICIPANTS_DISPLAY_CAP = 100;

export async function registerCoreRoutes(
  fastify: FastifyInstance,
  options: CommunityEngagementOptions = {}
) {
  const engagement = options.engagement ?? new EngagementService(fastify.prisma);
  // Route pour verifier la disponibilite d'un identifiant de communaute
  fastify.get('/communities/check-identifier/:identifier', {
    onRequest: [fastify.authenticate],
    config: { rateLimit: communityIdentifierRateLimit('identifier-probe', COMMUNITY_IDENTIFIER_PROBE_RATE, 'ferme') },
    schema: {
      description: 'Check if a community identifier is available for use. Returns whether the identifier is already taken by another community.',
      tags: ['communities'],
      summary: 'Check identifier availability',
      params: {
        type: 'object',
        required: ['identifier'],
        properties: {
          identifier: {
            type: 'string',
            description: 'Community identifier to check (e.g., "mshy_mycommunity")',
            minLength: 1
          }
        }
      },
      response: {
        200: {
          description: 'Successfully checked identifier availability',
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: {
              type: 'object',
              properties: {
                available: { type: 'boolean', description: 'Whether the identifier is available' },
                identifier: { type: 'string', description: 'The checked identifier' }
              }
            }
          }
        },
        401: {
          description: 'User not authenticated',
          ...errorResponseSchema
        },
        429: {
          description: 'Too many identifier checks for this account (RATE_LIMIT_EXCEEDED) — #23541',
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
      const { identifier } = request.params as { identifier: string };

      // Verifier si l'identifiant existe deja
      const existingCommunity = await fastify.prisma.community.findUnique({
        where: { identifier }
      });

      return sendSuccess(reply, {
        available: !existingCommunity,
        identifier
      });
    } catch (error) {
      logger.error('Error checking identifier availability', error as Error);
      return sendInternalError(reply, 'Failed to check identifier availability');
    }
  });

  // Route pour obtenir toutes les communautes de l'utilisateur connecte
  fastify.get('/communities', {
    onRequest: [fastify.authenticate],
    schema: {
      description: 'Retrieve all communities that the authenticated user is a member of or created. Supports pagination and search filtering by name or identifier.',
      tags: ['communities'],
      summary: 'Get user communities',
      querystring: {
        type: 'object',
        properties: {
          search: {
            type: 'string',
            description: 'Search query to filter communities by name or identifier (minimum 2 characters)',
            minLength: 2
          },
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
          }
        }
      },
      response: {
        200: {
          description: 'Successfully retrieved communities',
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: {
              type: 'array',
              items: communitySchema
            },
            pagination: {
              type: 'object',
              properties: {
                total: { type: 'number', description: 'Total number of communities matching the query' },
                limit: { type: 'number', description: 'Number of items per page' },
                offset: { type: 'number', description: 'Number of items skipped' },
                hasMore: { type: 'boolean', description: 'Whether there are more items to fetch' }
              }
            }
          }
        },
        401: {
          description: 'User not authenticated',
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
      // Utiliser le nouveau systeme d'authentification unifie
      const authContext = (request as unknown as UnifiedAuthRequest).authContext;
      if (!authContext || !authContext.isAuthenticated || !authContext.registeredUser) {
        return sendUnauthorized(reply, 'User must be authenticated');
      }

      const userId = authContext.userId;
      const { search, offset = '0', limit = '20' } = request.query as { search?: string; offset?: string; limit?: string };

      const { offset: offsetNum, limit: limitNum } = validatePagination(offset, limit);

      // Build where clause with optional search
      //
      // #8876 — une communauté DÉSACTIVÉE par l'administration (`isActive:
      // false`) n'est plus listée : sans cette clause le geste d'administration
      // écrirait une colonne que personne ne lit.
      const whereClause: any = {
        OR: [
          { createdBy: userId },
          { id: { in: await activeCommunityIdsOf(fastify.prisma, userId) } }
        ],
        AND: [openCommunities]
      };

      // Add search filter if provided (search by name or identifier)
      if (search && search.length >= 2) {
        whereClause.AND.push({
          OR: [
            { name: { contains: search, mode: 'insensitive' } },
            { identifier: { contains: search, mode: 'insensitive' } }
          ]
        });
      }

      const [communities, totalCount] = await Promise.all([
        fastify.prisma.community.findMany({
          where: whereClause,
          include: communityDetailInclude(userId),
          orderBy: { createdAt: 'desc' },
          skip: offsetNum,
          take: limitNum
        }),
        fastify.prisma.community.count({ where: whereClause })
      ]);

      sendPaginatedSuccess(reply, communities.map((community) => communityForViewer(community, userId)), {
        total: totalCount,
        limit: limitNum,
        offset: offsetNum,
        hasMore: offsetNum + communities.length < totalCount
      });
    } catch (error) {
      logger.error('Error fetching communities', error as Error);
      sendInternalError(reply, 'Failed to fetch communities');
    }
  });

  // Route pour obtenir une communaute par ID ou identifier
  fastify.get('/communities/:id', {
    onRequest: [fastify.authenticate],
    schema: {
      description: 'Retrieve a specific community by its unique ID or human-readable identifier. Access is restricted to community members for private communities: a stranger gets the same 404 as an unknown id (#21978). Public communities can be viewed by any authenticated user.',
      tags: ['communities'],
      summary: 'Get a community by ID or identifier',
      params: {
        type: 'object',
        required: ['id'],
        properties: {
          id: {
            type: 'string',
            description: 'Community unique ID or identifier (e.g., "mshy_mycommunity")'
          }
        }
      },
      response: {
        200: {
          description: 'Successfully retrieved community',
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
      const include = communityDetailInclude(userId);

      // #8876 — une communauté désactivée n'existe plus pour un lecteur public.
      const community =
        (isValidObjectId(id) ? await fastify.prisma.community.findFirst({ where: { id, ...openCommunities }, include }) : null) ??
        (await fastify.prisma.community.findFirst({ where: { identifier: id, ...openCommunities }, include }));

      if (!community) {
        return sendNotFound(reply, 'Community not found');
      }

      const served = communityForViewer(community, userId);

      // #21978 — une communauté privée n'existe pas pour un étranger : même réponse qu'un identifiant inventé.
      if (served.currentUserRole === null && community.isPrivate) {
        return sendNotFound(reply, COMMUNITY_NOT_FOUND);
      }

      const onlineMemberCount = await countOnlineMembers({
        prisma: fastify.prisma,
        privacy: new PrivacyPreferencesService(fastify.prisma),
        communityId: community.id,
        viewerId: userId,
      }).catch((error: unknown) => {
        logger.warn('Online member count unavailable', { communityId: community.id, error: String(error) });
        return null;
      });

      const joinRequestInput = {
        communityId: community.id,
        viewerId: userId,
        requiresJoinApproval: community.requiresJoinApproval === true,
        isMember: served.currentUserRole !== null,
      };
      const currentUserJoinRequest = await viewerJoinRequestState(fastify.prisma, {
        ...joinRequestInput,
        onReopened: (reopened) => scheduleCommunityJoinRequestedFrom(fastify, reopened),
      });
      const currentUserJoinRetryAt = currentUserJoinRequest === null ? await viewerJoinRetryAt(fastify.prisma, joinRequestInput) : null;

      sendSuccess(reply, { ...served, onlineMemberCount, currentUserJoinRequest, currentUserJoinRetryAt });
    } catch (error) {
      logger.error('Error fetching community', error as Error);
      sendInternalError(reply, 'Failed to fetch community');
    }
  });

  // Route pour creer une nouvelle communaute
  fastify.post('/communities', {
    onRequest: [fastify.authenticate],
    config: { rateLimit: communityIdentifierRateLimit('create', COMMUNITY_CREATION_RATE, 'ouvert') },
    schema: {
      description: 'Create a new community. The authenticated user becomes the creator and is automatically added as an admin member. The identifier is auto-generated from the name with a "mshy_" prefix unless a custom identifier is provided.',
      tags: ['communities'],
      summary: 'Create a community',
      body: createCommunityRequestSchema,
      response: {
        201: {
          description: 'Community successfully created',
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: communitySchema
          }
        },
        400: {
          description: 'Invalid community (INVALID_COMMUNITY) — e.g. an avatar that is not an identity image reference',
          ...errorResponseSchema
        },
        401: {
          description: 'User not authenticated',
          ...errorResponseSchema
        },
        409: {
          description: 'Community identifier already exists',
          ...errorResponseSchema
        },
        429: {
          description: 'Too many community creations for this account (RATE_LIMIT_EXCEEDED) — #23541',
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
      const parsed = CreateCommunitySchema.safeParse(request.body);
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

      if (validatedData.avatar !== undefined && !(await identityImageIsCallers(fastify.prisma, { userId, reference: validatedData.avatar }))) {
        return sendBadRequest(reply, 'Invalid community', { code: IDENTITY_IMAGE_NOT_OWNED });
      }

      // Generer l'identifier
      const identifier = generateIdentifier(validatedData.name, validatedData.identifier);

      // Verifier que l'identifier est unique
      const existingCommunity = await fastify.prisma.community.findUnique({
        where: { identifier }
      });

      if (existingCommunity) {
        return sendConflict(reply, `A community with identifier "${identifier}" already exists`);
      }

      // Creer la communaute ET automatiquement ajouter le createur comme membre ADMIN
      const community = await fastify.prisma.community.create({
        data: {
          name: SecuritySanitizer.sanitizePlainText(validatedData.name),
          identifier: identifier,
          description: validatedData.description !== undefined ? SecuritySanitizer.sanitizePlainText(validatedData.description) : undefined,
          avatar: validatedData.avatar,
          isPrivate: validatedData.isPrivate ?? true,
          requiresJoinApproval: validatedData.requiresJoinApproval ?? false,
          createdBy: userId,
          // Automatiquement ajouter le createur comme membre avec le role ADMIN
          members: {
            create: {
              userId: userId,
              role: CommunityRole.ADMIN as string
            }
          }
        },
        include: {
          creator: {
            select: {
              id: true,
              username: true,
              displayName: true,
              avatar: true
            }
          },
          members: {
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
          },
          _count: { select: COMMUNITY_ACTIVE_COUNTS }
        }
      });

      // Succès « cercles » (#5759) — APRÈS l'ACK métier. Le créateur rejoint
      // aussi son cercle : les deux familles (`create.count`, `create.size`)
      // sont évaluées d'un seul événement.
      void new CerclesAchievements(fastify.prisma).recordEvent({
        kind: 'community.create',
        userId,
        communityId: community.id,
      }).catch(() => undefined);

      // `social.community_created` (#8959) — la communauté est écrite.
      engagement
        .recordActivity(userId, 'social.community_created', { targetId: community.id })
        .catch((err: unknown) => logger.warn('engagement social.community_created failed', { err }));

      return sendSuccess(reply, flattenCommunityCounts(community), { statusCode: 201 });
    } catch (error) {
      logger.error('Error creating community', error as Error);
      return sendInternalError(reply, 'Failed to create community');
    }
  });

  // Route pour obtenir les conversations d'une communaute
  fastify.get('/communities/:id/conversations', {
    onRequest: [fastify.authenticate],
    schema: {
      description: 'Retrieve conversations within a community, one page at a time. Only returns conversations where the authenticated user is a member. Results are sorted by most recently updated.',
      tags: ['communities'],
      summary: 'Get community conversations (paginated)',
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
            description: 'Number of conversations to skip for pagination',
            default: '0',
            pattern: '^[0-9]+$'
          },
          limit: {
            type: 'string',
            description: 'Maximum number of conversations to return (max 100)',
            default: '20',
            pattern: '^[0-9]+$'
          }
        }
      },
      response: {
        200: {
          description: 'Successfully retrieved community conversations',
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: {
              type: 'array',
              items: communityConversationSchema
            },
            pagination: {
              type: 'object',
              properties: {
                total: { type: 'number', description: 'Total number of conversations matching the query' },
                limit: { type: 'number', description: 'Number of items per page' },
                offset: { type: 'number', description: 'Number of items skipped' },
                hasMore: { type: 'boolean', description: 'Whether there are more items to fetch' }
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
      const { offset = '0', limit = '20' } = request.query as { offset?: string; limit?: string };
      const { offset: offsetNum, limit: limitNum } = validatePagination(offset, limit);

      // Verifier l'acces a la communaute
      // #8876 — communauté désactivée par l'administration : 404, comme pour les lecteurs publics.
const community = await fastify.prisma.community.findFirst({
        where: { id, ...openCommunities },
        select: {
          createdBy: true,
          isPrivate: true,
          members: { where: activeMembershipOf(userId), select: { userId: true }, take: 1 }
        }
      });

      if (!community) {
        return sendNotFound(reply, 'Community not found');
      }

      // #21978 — une communauté privée n'existe pas pour un étranger : même réponse qu'un identifiant inventé.
      if (hiddenFromViewer(community, userId)) {
        return sendNotFound(reply, COMMUNITY_NOT_FOUND);
      }

      // BORNÉ (#4165). Ni pagination ni `take` : TOUTES les conversations de
      // la communauté sortaient d'un coup, chacune avec la LISTE COMPLÈTE de
      // ses participants et leur profil — sur une communauté à des centaines
      // de salons et de membres, une charge proportionnelle à l'un ET
      // l'autre à CHAQUE ouverture de l'onglet. Deux bornes distinctes,
      // posées dans la requête elle-même :
      // - `skip`/`take` sur la liste des CONVERSATIONS (comme le fait déjà
      //   `GET /communities` juste au-dessus, même convention) ;
      // - `take` sur la relation `participants` DE CHAQUE conversation —
      //   Prisma l'accepte comme option de relation, au même titre que
      //   `where`/`include` ; au-delà du plafond, un client qui a besoin de
      //   la liste exhaustive des membres d'UNE conversation appelle déjà
      //   `GET /conversations/:id/participants` (paginée séparément).
      // #19541 — ce que le membre peut OUVRIR, au même filtre que
      // `GET /conversations` (`core-list.ts`) : une participation VIVANTE (ni
      // partie, ni BANNIE) dans une conversation ACTIVE (ni fermée, ni rendue
      // obsolète — les deux écritures posent `isActive: false`). Le total
      // paginé lit le même `where`.
      //
      // #20209 — ce commentaire AFFIRMAIT « ni bannie » au-dessus d'une clause
      // qui ne portait que `isActive: true`, et invoquait comme preuve une
      // jumelle qui ne la portait pas davantage. **Un commentaire qui invoque
      // une jumelle comme preuve de conformité est une affirmation DOUBLE** —
      // la règle, et le fait que l'autre site l'applique — et les deux moitiés
      // étaient fausses. Les deux clauses épellent la loi depuis ce lot.
      const whereClause = {
        communityId: id,
        isActive: true,
        participants: {
          some: { userId: userId, ...PARTICIPATION_VIVANTE }
        }
      };

      const [conversations, totalCount] = await Promise.all([
        fastify.prisma.conversation.findMany({
          where: whereClause,
          include: {
            participants: {
              where: { isActive: true },
              take: COMMUNITY_CONVERSATION_PARTICIPANTS_DISPLAY_CAP,
              orderBy: { joinedAt: 'asc' },
              include: {
                user: {
                  select: {
                    id: true,
                    username: true,
                    displayName: true,
                    avatar: true,
                    isOnline: true
                  }
                }
              }
            },
            _count: {
              select: {
                messages: true,
                ...conversationActiveMemberCountSelect
              }
            }
          },
          orderBy: {
            updatedAt: 'desc'
          },
          skip: offsetNum,
          take: limitNum
        }),
        fastify.prisma.conversation.count({ where: whereClause })
      ]);

      // Présence des co-participants — critère STRICT avec le viewer réel.
      // Être co-participant de la même conversation (ni même co-membre de la
      // communauté) ne vaut plus d'accès à la présence de l'autre (directive
      // produit 2026-08-25) : seuls soi-même, un admin global, ou un ami
      // accepté (selon SES préférences) voient `isOnline`/`lastActiveAt`. Le
      // contrôle d'accès ci-dessus, lui, ne referme que les communautés
      // PRIVÉES — il ne gouverne pas la présence des lignes rendues.
      //
      // Gate posé dans le MÊME lot que la déclaration du schéma : `user`
      // portait `isOnline` brut, et seul le `{ type: 'object' }` nu l'empêchait
      // de sortir. Déclarer sans gater aurait publié la fuite.
      const gated = await gateConversationParticipantsPresence(fastify.prisma, viewerFromRequest(request), conversations);

      // `memberCount` est l'effectif ACTIF compté à la lecture, jamais la
      // colonne `Conversation.memberCount`, que rien n'écrit (#19541).
      const served = gated.map(conversation => ({ ...conversation, memberCount: conversation._count.participants }));

      return sendPaginatedSuccess(reply, served, {
        total: totalCount,
        limit: limitNum,
        offset: offsetNum,
        hasMore: offsetNum + conversations.length < totalCount
      });
    } catch (error) {
      logger.error('Error fetching community conversations', error as Error);
      return sendInternalError(reply, 'Failed to fetch community conversations');
    }
  });

  // Route pour ajouter une conversation existante a une communaute
  fastify.post('/communities/:id/conversations/:conversationId', {
    onRequest: [fastify.authenticate],
    schema: {
      description: 'Add an existing conversation to a community. The authenticated user must be an admin/creator of both the community and the conversation.',
      tags: ['communities'],
      summary: 'Add conversation to community',
      params: {
        type: 'object',
        required: ['id', 'conversationId'],
        properties: {
          id: {
            type: 'string',
            description: 'Community unique ID'
          },
          conversationId: {
            type: 'string',
            description: 'Conversation unique ID to add'
          }
        }
      },
      response: {
        200: {
          description: 'Successfully added conversation to community',
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: communityConversationSchema
          }
        },
        401: { description: 'User not authenticated', ...errorResponseSchema },
        403: { description: 'Insufficient permissions', ...errorResponseSchema },
        404: { description: 'Community or conversation not found', ...errorResponseSchema },
        409: { description: 'More people than one gesture may add (COMMUNITY_ADDITION_TOO_MANY_ENTRANTS, #20704)', ...communityAdditionTooManySchema },
        429: { description: 'Too many people added to communities without their consent', ...errorResponseSchema },
        500: { description: 'Internal server error', ...errorResponseSchema }
      }
    }
  }, async (request, reply) => {
    try {
      const { id, conversationId } = request.params as { id: string; conversationId: string };

      const authContext = (request as unknown as UnifiedAuthRequest).authContext;
      if (!authContext || !authContext.isAuthenticated || !authContext.registeredUser) {
        return sendUnauthorized(reply, 'User must be authenticated');
      }

      const userId = authContext.userId;

      // Verify community exists and user is admin/creator
      // #8876 — communauté désactivée par l'administration : 404, comme pour les lecteurs publics.
const community = await fastify.prisma.community.findFirst({
        where: { id, ...openCommunities },
        select: {
          id: true,
          createdBy: true,
          isPrivate: true,
          members: { where: activeMembershipOf(userId), select: { role: true }, take: 1 }
        }
      });

      if (!community) {
        return sendNotFound(reply, 'Community not found');
      }

      // #21978 — une communauté privée n'existe pas pour un étranger : même réponse qu'un identifiant inventé.
      if (hiddenFromViewer(community, userId)) {
        return sendNotFound(reply, COMMUNITY_NOT_FOUND);
      }

      const isCreator = community.createdBy === userId;
      const isAdmin = community.members[0]?.role === CommunityRole.ADMIN;

      if (!isCreator && !isAdmin) {
        return sendForbidden(reply, 'Only community admins can add conversations');
      }

      // Verify conversation exists and user has access
      const conversation = await fastify.prisma.conversation.findFirst({
        where: { id: conversationId },
        select: {
          id: true,
          type: true,
          encryptionMode: true,
          communityId: true,
          participants: {
            // `bannedAt` EST la moitié de la loi, et la projection est le
            // seul endroit où elle peut entrer (#20136) : `participationEstVivante`
            // lit `row.bannedAt == null`, et un champ NON PROJETÉ vaut
            // `undefined`, dont `undefined == null` est VRAI. Juger la loi sans
            // charger la colonne est donc un no-op MUET — la garde a l'air
            // posée, elle rend `true` pour un banni, et aucun témoin de garde
            // ne peut le voir. « Un `where` n'est pas une projection », et un
            // prédicat jugé APRÈS lecture ne vaut que ce que la lecture a
            // demandé.
            select: { userId: true, role: true, isActive: true, bannedAt: true },
          }
        }
      });

      if (!conversation) {
        return refuserCommeIntrouvable(reply);
      }

      // Le Swagger de cette route promet « admin/creator of BOTH the community
      // and the conversation ». La moitié « conversation » n'était appliquée
      // nulle part : `participants` était chargé et jamais lu, `communityId`
      // sélectionné et jamais vérifié — ce qui donnait à la lecture l'apparence
      // d'un contrôle. N'importe quel administrateur de communauté pouvait donc
      // rattacher à la sienne n'importe quelle conversation du système dont il
      // connaissait l'identifiant, et en recevoir la liste des participants
      // dans la réponse (#4191).
      // #20136 — la PARTICIPATION VIVANTE, et deux écarts corrigés d'un coup.
      // `p.isActive !== false` admettait une ligne dont `isActive` est ABSENT ou
      // nul — « non faux » n'est pas « vrai » — et ne disait RIEN de `bannedAt` :
      // un administrateur de conversation BANNI rattachait « sa » conversation à
      // une communauté. Le second écart est le plus discret des deux, et c'est
      // celui qu'un correctif pressé laisse derrière lui.
      const participantAppelant = conversation.participants.find(
        (p: { userId: string | null; isActive?: boolean; bannedAt?: Date | null }) =>
          p.userId === userId && participationEstVivante(p)
      );
      const administreLaConversation = Boolean(
        participantAppelant &&
        hasMinimumMemberRole(participantAppelant.role ?? MemberRole.MEMBER, MemberRole.ADMIN)
      );

      if (!administreLaConversation) {
        // 404 et non 403 : distinguer « elle existe mais tu n'y as pas droit »
        // de « elle n'existe pas » ferait de cette route un oracle d'existence
        // sur tout identifiant de conversation.
        return refuserCommeIntrouvable(reply);
      }

      // #17117 — une conversation externe n'a qu'un membre Meeshy, et #16188 —
      // un tête-à-tête chiffré de bout en bout reste à deux : un salon donnerait
      // des droits sur elle aux administrateurs de la communauté.
      const closedToNewMembers = newMemberRefusal(conversation);
      if (closedToNewMembers) {
        return sendConflict(reply, closedToNewMembers.message, { code: closedToNewMembers.code });
      }

      // Administrer la conversation ne donne pas le droit de la SOUSTRAIRE à
      // une communauté tierce : celle-ci la perdrait sans que personne y
      // consente. Le déplacement exige donc aussi un droit à la SOURCE.
      if (conversation.communityId && conversation.communityId !== id) {
        const source = await fastify.prisma.community.findFirst({
          where: { id: conversation.communityId },
          select: {
            createdBy: true,
            members: { where: activeMembershipOf(userId), select: { role: true }, take: 1 }
          }
        });

        const peutDetacher = Boolean(
          source && (source.createdBy === userId || source.members[0]?.role === CommunityRole.ADMIN)
        );

        if (!peutDetacher) {
          // 403 ici, et non 404 : l'appelant administre la conversation, donc
          // il en connaît déjà l'existence — lui dire pourquoi on refuse ne
          // divulgue rien qu'il ne sache.
          return sendForbidden(reply, 'You must administer the community this conversation currently belongs to');
        }
      }

      // #16703 — rattacher à une communauté PRIVÉE fait de ses participants
      // les occupants d'un salon qu'elle réserve à ses membres : ils y entrent
      // sous la loi d'une invitation (`planCommunityAdmission`), ou rien ne
      // se rattache.
      const admission = community.isPrivate
        ? await planCommunityAdmission(fastify.prisma, {
            communityId: id,
            actorId: userId,
            createdBy: community.createdBy,
            isPrivate: true,
            actorRole: community.members[0]?.role ?? null,
            // #20136 — LA MÊME LOI, et c'est ici qu'elle pèse le plus lourd :
            // cette liste n'affiche rien, elle ÉCRIT. `applyCommunityAdmission`
            // crée une ligne `CommunityMember` pour chacun, donc un participant
            // banni de la conversation devenait MEMBRE de la communauté privée
            // à laquelle on la rattache — une appartenance qu'aucune autre porte
            // ne lui aurait donnée, obtenue par un geste qui parle d'autre chose.
            //
            // La porte vingt lignes plus haut et cette liste lisent le MÊME
            // relevé sous le MÊME prédicat : les deux écarts avaient une seule
            // cause, ils ont une seule correction.
            participantIds: conversation.participants
              .filter((p: { userId: string | null; isActive?: boolean; bannedAt?: Date | null }) =>
                participationEstVivante(p)
              )
              .flatMap((p: { userId: string | null }) => (p.userId ? [p.userId] : [])),
            admitActor: false,
          })
        : null;
      if (admission?.kind === 'refused' && admission.reason === 'invite-forbidden') {
        return sendForbidden(reply, 'Only admins and moderators can add people to a private community', { code: 'COMMUNITY_INVITE_FORBIDDEN' });
      }
      // #20694 — faire entrer les participants, c'est inviter : le budget de #19812 se paie avant toute écriture.
      const budget = admission ? await spendCommunitySalonAdmissionUndoable(fastify, userId, admission) : null;
      if (budget && !budget.verdict.allowed) return refuseCommunityAddition(reply, budget.verdict);
      if (admission?.kind === 'refused') {
        return sendForbidden(reply, 'Some participants cannot join this private community', { code: 'COMMUNITY_PARTICIPANT_NOT_ADDABLE' });
      }

      // L'admission s'écrit AVANT le rattachement : si elle échoue, rien n'est
      // rattaché (au pire des membres en plus, jamais un salon ouvert), et le
      // débit se rend — sinon le rejouer remplirait la paire (acteur, entrant).
      if (admission?.kind === 'admitted') {
        await givenBackOnFailure(budget, applyCommunityAdmission(fastify.prisma, id, admission, communityMemberAnnouncerFrom(fastify)));
      }

      // Update conversation to belong to this community (allows moving between communities)
      const updated = await fastify.prisma.conversation.update({
        where: { id: conversationId },
        data: { communityId: id },
        include: {
          participants: {
            where: { isActive: true },
            include: {
              user: {
                select: {
                  id: true,
                  username: true,
                  displayName: true,
                  avatar: true,
                  isOnline: true
                }
              }
            }
          },
          _count: {
            select: { messages: true, ...conversationActiveMemberCountSelect }
          }
        }
      });

      // Même gate que `GET /communities/:id/conversations` : la réponse porte
      // les MÊMES participants, par le même `include`, sous le MÊME schéma
      // fermé (`communityConversationSchema`). Le gate masque la présence de
      // `user` ET celle de la ligne `Participant` ; le schéma retient le reste
      // de la ligne que l'`include` rend (jeton de session, session anonyme).
      const [gated] = await gateConversationParticipantsPresence(fastify.prisma, viewerFromRequest(request), [updated]);
      return sendSuccess(reply, { ...gated, memberCount: gated._count.participants });
    } catch (error) {
      logger.error('Error adding conversation to community', error as Error);
      return sendInternalError(reply, 'Failed to add conversation to community');
    }
  });
}

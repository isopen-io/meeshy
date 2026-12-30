/**
 * Routes API pour la gestion du système d'affiliation
 */

import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import { CAMPAIGN_TOKENS_ONLY } from '../services/ReferralCodeService';
import { AffiliateTrackingService } from '../services/AffiliateTrackingService';
import { SecuritySanitizer } from '../utils/sanitize';
import { validatePagination } from '../utils/pagination';
import {
  errorResponseSchema,
} from '@meeshy/shared/types/api-schemas';
import { affiliateStatsResponseSchema } from './affiliate-response-schemas';
import { withReferralFunnelIfAvailable } from '../services/referrals/referralFunnel';
import { UnifiedAuthRequest } from '../middleware/auth';
import { generateUniquePublicIdentifier } from '../utils/public-identifier';
import { enhancedLogger } from '../utils/logger-enhanced.js';
import { sendSuccess, sendInternalError, sendNotFound, sendUnauthorized, sendBadRequest, sendPaginatedSuccess } from '../utils/response';
import { EngagementService } from '../services/engagement/EngagementService';
import { linkVisitorFromRequest } from './links/utils/link-visitor';
import { isShareLinkOpen } from '../services/conversationCard';
import { AFFILIATE_INVITER_SELECT, affiliateInviterOf } from '../services/linkUnfurl/affiliate';
import { affiliateReferralAnnouncer } from '../services/affiliate-referral-announce';
import { affiliateFriendshipAnnouncer } from '../services/affiliate-friendship-announce';
import { linkActivityRelayOf } from '../socketio/linkActivityEvents';

const logger = enhancedLogger.child({ module: 'AffiliateRoutes' });

// Schémas de validation Zod
const createAffiliateTokenSchema = z.object({
  name: z.string().min(1).max(100),
  maxUses: z.number().int().positive().optional(),
  expiresAt: z.iso.datetime().optional(),
});

const affiliateLinkSchema = z.object({
  token: z.string().min(1),
});

const affiliateStatsSchema = z.object({
  tokenId: z.string().optional(),
  status: z.enum(['pending', 'completed', 'expired']).optional(),
});

const trackVisitSchema = z.object({
  token: z.string(),
  visitorData: z.object({
    ipAddress: z.string().optional(),
    userAgent: z.string().optional(),
    referrer: z.string().optional(),
    country: z.string().optional(),
    language: z.string().optional(),
  }).optional()
});

const registerAffiliateSchema = z.object({
  token: z.string(),
  referredUserId: z.string(),
  sessionKey: z.string().optional(),
});

/**
 * Préfixe de famille du jeton d'affiliation — conservé : il rend la valeur
 * reconnaissable dans une URL de parrainage et dans les journaux.
 */
export const AFFILIATE_TOKEN_PREFIX = 'aff_';

/**
 * Un jeton d'affiliation garanti libre sur sa colonne, tiré au CSPRNG.
 * `aff_` + 8 caractères base62 = **12 caractères**, contre 31 auparavant.
 * L'escalade anti-collision et le dimensionnement viennent de la loi partagée
 * (`utils/public-identifier.ts`), qui sert aussi les liens de partage.
 */
export async function generateUniqueAffiliateToken(prisma: {
  affiliateToken: { findUnique: (args: any) => Promise<{ id: string } | null> };
}): Promise<string> {
  return generateUniquePublicIdentifier({
    prefix: AFFILIATE_TOKEN_PREFIX,
    label: "jeton d'affiliation",
    isTaken: async (candidate) => {
      const existing = await prisma.affiliateToken.findUnique({
        where: { token: candidate },
        select: { id: true }
      });
      return existing !== null;
    }
  });
}

export default async function affiliateRoutes(fastify: FastifyInstance) {
  const engagement = new EngagementService(fastify.prisma);

  /**
   * `social.link_visit` (#8959) : une visite par un lien d'affiliation crédite
   * son créateur, hors du chemin de la réponse. Le visiteur est établi depuis
   * la REQUÊTE — le corps de `track-visit` porte des « données visiteur » que
   * le client choisit, et qui ne doivent décider ni qui compte ni combien.
   */
  const creditAffiliateVisit = (request: FastifyRequest, creatorId: string, token: string): void => {
    const visitor = linkVisitorFromRequest(request as FastifyRequest & Partial<UnifiedAuthRequest>);
    engagement
      .recordLinkVisit({ creatorId, linkKey: `affiliate:${token}`, visitorKey: visitor.key, visitorUserId: visitor.userId })
      .catch((err: unknown) => logger.warn('engagement social.link_visit failed', { err } as never));
  };

  /**
   * POST /affiliate/tokens
   * Create a new affiliate/referral token for user invitations
   */
  fastify.post('/affiliate/tokens', {
    onRequest: [fastify.authenticate],
    schema: {
      description: 'Create a new affiliate token for user referrals. Generates a unique token and affiliate link that can be shared to track new user signups. Authenticated users only.',
      tags: ['affiliate'],
      summary: 'Create affiliate token',
      body: {
        type: 'object',
        required: ['name'],
        properties: {
          name: {
            type: 'string',
            minLength: 1,
            maxLength: 100,
            description: 'Friendly name for this affiliate token (e.g., "Twitter Campaign", "Friend Invite")'
          },
          maxUses: {
            type: 'number',
            minimum: 1,
            description: 'Maximum number of times this token can be used (optional, unlimited if not specified)'
          },
          expiresAt: {
            type: 'string',
            format: 'date-time',
            description: 'Token expiration date in ISO 8601 format (optional, never expires if not specified)',
            example: '2024-12-31T23:59:59Z'
          }
        }
      },
      response: {
        200: {
          description: 'Affiliate token created successfully',
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: {
              type: 'object',
              properties: {
                id: { type: 'string', description: 'Token database ID' },
                token: { type: 'string', description: 'Unique affiliate token code' },
                name: { type: 'string', description: 'Token friendly name' },
                affiliateLink: {
                  type: 'string',
                  format: 'uri',
                  description: 'Complete shareable affiliate link',
                  example: 'https://app.meeshy.me/signup/affiliate/aff_1234567890_abc'
                },
                maxUses: { type: 'number', nullable: true, description: 'Maximum uses allowed' },
                currentUses: { type: 'number', description: 'Current use count' },
                isActive: { type: 'boolean', description: 'Whether token is active' },
                expiresAt: { type: 'string', format: 'date-time', nullable: true, description: 'Expiration date' },
                createdAt: { type: 'string', format: 'date-time', description: 'Creation timestamp' },
                _count: {
                  type: 'object',
                  properties: {
                    affiliations: { type: 'number', description: 'Number of successful referrals' }
                  }
                },
                clickCount: { type: 'number', description: 'Number of link clicks' }
              }
            }
          }
        },
        401: {
          description: 'Authentication required',
          ...errorResponseSchema
        },
        500: {
          description: 'Internal server error',
          ...errorResponseSchema
        }
      }
    }
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const authContext = (request as UnifiedAuthRequest).authContext;
      if (!authContext || !authContext.isAuthenticated || !authContext.registeredUser) {
        return sendUnauthorized(reply, 'Authentication required');
      }

      const userId = authContext.userId;
      const body = createAffiliateTokenSchema.parse(request.body);
      const { name, maxUses, expiresAt } = body;

      // Jeton PUBLIC d'affiliation — il vit dans une URL de parrainage
      // (`/signup/affiliate/<token>`) et il EST la capacité : qui le devine
      // s'attribue le parrainage. Il valait `aff_<Date.now()>_<13 base36>`,
      // soit 31 caractères qui donnaient l'instant de création en clair, tirés
      // d'un `Math.random()` prédictible — et créés SANS aucune vérification
      // d'unicité, alors que la colonne porte un index `@unique` : une
      // collision se serait présentée à l'appelant sous la forme d'un 500.
      // Voir `utils/public-identifier.ts`.
      const token = await generateUniqueAffiliateToken(fastify.prisma);
      
      // Créer le token d'affiliation
      const affiliateToken = await fastify.prisma.affiliateToken.create({
        data: {
          token,
          name: SecuritySanitizer.sanitizeText(name),
          createdBy: userId,
          maxUses,
          expiresAt: expiresAt ? new Date(expiresAt) : null,
        },
        include: {
          creator: {
            select: {
              id: true,
              username: true,
              firstName: true,
              lastName: true,
              displayName: true,
              avatar: true
            }
          }
        }
      });

      // `social.affiliate_link_created` (#8959) — le geste de l'auteur, pas les
      // jetons qu'une invitation par e-mail fabrique pour lui.
      engagement
        .recordActivity(userId, 'social.affiliate_link_created')
        .catch((err: unknown) => logger.warn('engagement social.affiliate_link_created failed', { err } as never));

      // Construire le lien d'affiliation avec le format /signup/affiliate/TOKEN
      const baseUrl = process.env.FRONTEND_URL || 'http://localhost:3100';
      const affiliateLink = `${baseUrl}/signup/affiliate/${token}`;

      return sendSuccess(reply, {
        id: affiliateToken.id,
        token: affiliateToken.token,
        name: affiliateToken.name,
        affiliateLink,
        maxUses: affiliateToken.maxUses,
        currentUses: affiliateToken.currentUses,
        isActive: !affiliateToken.expiresAt || affiliateToken.expiresAt > new Date(),
        expiresAt: affiliateToken.expiresAt?.toISOString(),
        createdAt: affiliateToken.createdAt.toISOString(),
        _count: { affiliations: 0 },
        clickCount: 0
      });
    } catch (error) {
      logger.error('Erreur création token affiliation', error as Error);
      return sendInternalError(reply, 'Erreur lors de la création du token d\'affiliation');
    }
  });

  /**
   * GET /affiliate/tokens
   * Get all affiliate tokens created by the authenticated user
   */
  fastify.get('/affiliate/tokens', {
    onRequest: [fastify.authenticate],
    schema: {
      description: 'Retrieve all affiliate tokens created by the authenticated user with pagination support. Returns tokens with usage statistics and full affiliate links.',
      tags: ['affiliate'],
      summary: 'List user affiliate tokens',
      querystring: {
        type: 'object',
        properties: {
          offset: {
            type: 'number',
            minimum: 0,
            default: 0,
            description: 'Number of tokens to skip (for pagination)'
          },
          limit: {
            type: 'number',
            minimum: 1,
            maximum: 100,
            default: 50,
            description: 'Maximum number of tokens to return'
          }
        }
      },
      response: {
        200: {
          description: 'Affiliate tokens retrieved successfully',
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string', description: 'Token ID' },
                  token: { type: 'string', description: 'Unique affiliate token' },
                  name: { type: 'string', description: 'Token friendly name' },
                  affiliateLink: { type: 'string', format: 'uri', description: 'Complete affiliate link' },
                  maxUses: { type: 'number', nullable: true, description: 'Maximum uses allowed' },
                  currentUses: { type: 'number', description: 'Current use count' },
                  isActive: { type: 'boolean', description: 'Whether token is active' },
                  expiresAt: { type: 'string', format: 'date-time', nullable: true, description: 'Expiration date' },
                  createdAt: { type: 'string', format: 'date-time', description: 'Creation timestamp' },
                  _count: {
                    type: 'object',
                    properties: {
                      affiliations: { type: 'number', description: 'Number of successful referrals' }
                    }
                  }
                }
              }
            },
            pagination: {
              type: 'object',
              properties: {
                total: { type: 'number', description: 'Total number of tokens' },
                limit: { type: 'number', description: 'Items per page' },
                offset: { type: 'number', description: 'Current offset' },
                hasMore: { type: 'boolean', description: 'Whether more items exist' }
              }
            }
          }
        },
        401: {
          description: 'Authentication required',
          ...errorResponseSchema
        },
        500: {
          description: 'Internal server error',
          ...errorResponseSchema
        }
      }
    }
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const authContext = (request as UnifiedAuthRequest).authContext;
      if (!authContext || !authContext.isAuthenticated || !authContext.registeredUser) {
        return sendUnauthorized(reply, 'Authentication required');
      }

      const userId = authContext.userId;
      const { offset, limit } = request.query as { offset?: string; limit?: string };

      const pagination = validatePagination(offset, limit);

      const whereClause = { createdBy: userId, ...CAMPAIGN_TOKENS_ONLY };

      const [tokens, totalCount] = await Promise.all([
        fastify.prisma.affiliateToken.findMany({
          where: whereClause,
          include: {
            _count: {
              select: {
                affiliations: true
              }
            }
          },
          orderBy: {
            createdAt: 'desc'
          },
          skip: pagination.offset,
          take: pagination.limit
        }),
        fastify.prisma.affiliateToken.count({ where: whereClause })
      ]);

      // Fallback: si _count n'est pas disponible, compter manuellement
      const tokensWithCounts = await Promise.all(tokens.map(async (token) => {
        if (token._count === undefined || token._count.affiliations === undefined) {
          const count = await fastify.prisma.affiliateRelation.count({
            where: {
              affiliateTokenId: token.id
            }
          });
          return {
            ...token,
            _count: {
              affiliations: count
            }
          };
        }
        return token;
      }));

      // Construire les liens d'affiliation avec le format /signup/affiliate/TOKEN
      const baseUrl = process.env.FRONTEND_URL || 'http://localhost:3100';
      const tokensWithLinks = tokensWithCounts.map(token => ({
        ...token,
        affiliateLink: `${baseUrl}/signup/affiliate/${token.token}`,
        createdAt: token.createdAt.toISOString(),
        expiresAt: token.expiresAt?.toISOString()
      }));

      return sendPaginatedSuccess(reply, tokensWithLinks, {
        total: totalCount,
        limit: pagination.limit,
        offset: pagination.offset,
        hasMore: pagination.offset + tokens.length < totalCount
      });
    } catch (error) {
      logger.error('Erreur récupération tokens', error as Error);
      return sendInternalError(reply, 'Erreur lors de la récupération des tokens');
    }
  });

  /**
   * GET /affiliate/stats
   * Get affiliate statistics and performance metrics
   */
  fastify.get('/affiliate/stats', {
    onRequest: [fastify.authenticate],
    schema: {
      description: 'Retrieve affiliate performance statistics for the authenticated user. Filter by specific token or status. Returns aggregated metrics including total referrals, conversions, and earnings.',
      tags: ['affiliate'],
      summary: 'Get affiliate statistics',
      querystring: {
        type: 'object',
        properties: {
          tokenId: {
            type: 'string',
            description: 'Filter statistics for a specific affiliate token'
          },
          status: {
            type: 'string',
            enum: ['pending', 'completed', 'expired'],
            description: 'Filter by affiliation status'
          }
        }
      },
      response: {
        200: affiliateStatsResponseSchema,
        400: {
          description: 'Bad request - invalid filter parameters',
          ...errorResponseSchema
        },
        401: {
          description: 'Authentication required',
          ...errorResponseSchema
        },
        500: {
          description: 'Internal server error',
          ...errorResponseSchema
        }
      }
    }
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const authContext = (request as UnifiedAuthRequest).authContext;
      if (!authContext || !authContext.isAuthenticated || !authContext.registeredUser) {
        return sendUnauthorized(reply, 'Authentication required');
      }

      const userId = authContext.userId;
      const query = affiliateStatsSchema.parse(request.query);
      const { tokenId, status } = query;

      const filters: any = {};
      if (tokenId) filters.tokenId = tokenId;
      if (status) filters.status = status;

      const result = await AffiliateTrackingService.getAffiliateStats(fastify.prisma, userId, filters);

      if (result.success) {
        return sendSuccess(reply, await withReferralFunnelIfAvailable(fastify.prisma, userId, result.data));
      } else {
        return sendBadRequest(reply, result.error);
      }
    } catch (error) {
      logger.error('Erreur récupération stats', error as Error);
      return sendInternalError(reply, 'Erreur lors de la récupération des statistiques');
    }
  });

  /**
   * GET /affiliate/validate/:token
   * Validate an affiliate token for the signup page
   */
  fastify.get('/affiliate/validate/:token', {
    schema: {
      description: 'Validate an affiliate/referral token before user signup. Checks if token is active, not expired, and within usage limits. Returns token details and affiliate user information if valid. No authentication required (public endpoint for signup flow).',
      tags: ['affiliate'],
      summary: 'Validate affiliate token',
      params: {
        type: 'object',
        required: ['token'],
        properties: {
          token: {
            type: 'string',
            description: 'Affiliate token code to validate',
            example: 'aff_1234567890_abc'
          }
        }
      },
      response: {
        200: {
          description: 'Token validation result (always returns 200 even if invalid)',
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: {
              type: 'object',
              properties: {
                isValid: {
                  type: 'boolean',
                  description: 'Whether the token is valid and can be used'
                },
                token: {
                  type: 'object',
                  nullable: true,
                  description: 'Token details (only present if valid)',
                  properties: {
                    id: { type: 'string', description: 'Token ID' },
                    name: { type: 'string', description: 'Token friendly name' },
                    token: { type: 'string', description: 'Token code' },
                    maxUses: { type: 'number', nullable: true, description: 'Maximum uses' },
                    currentUses: { type: 'number', description: 'Current use count' },
                    expiresAt: { type: 'string', format: 'date-time', nullable: true, description: 'Expiration date' }
                  }
                },
                affiliateUser: {
                  type: 'object',
                  nullable: true,
                  description: 'Affiliate user who created the token (only present if valid)',
                  properties: {
                    id: { type: 'string', description: 'User ID' },
                    username: { type: 'string', description: 'Username' },
                    firstName: { type: 'string', nullable: true, description: 'First name' },
                    lastName: { type: 'string', nullable: true, description: 'Last name' },
                    displayName: { type: 'string', nullable: true, description: 'Display name' },
                    avatar: { type: 'string', nullable: true, description: 'Avatar URL' },
                    banner: { type: 'string', nullable: true, description: 'Profile banner URL' }
                  }
                }
              }
            }
          }
        },
        500: {
          description: 'Internal server error',
          ...errorResponseSchema
        }
      }
    }
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const params = affiliateLinkSchema.parse(request.params);
      const { token } = params;

      const affiliateToken = await fastify.prisma.affiliateToken.findUnique({
        where: { token },
        include: {
          creator: { select: { id: true, ...AFFILIATE_INVITER_SELECT } }
        }
      });

      // Jeton inconnu, désactivé, échu ou épuisé : rien n'est servi.
      if (!affiliateToken || !isShareLinkOpen(affiliateToken, new Date())) {
        return sendSuccess(reply, { isValid: false });
      }

      // Un compte désactivé ou supprimé n'invite plus personne (#10559).
      const inviter = affiliateInviterOf(affiliateToken.creator);
      if (inviter === null) {
        return sendSuccess(reply, { isValid: false });
      }

      return sendSuccess(reply, {
        isValid: true,
        token: {
          id: affiliateToken.id,
          name: affiliateToken.name,
          token: affiliateToken.token,
          maxUses: affiliateToken.maxUses,
          currentUses: affiliateToken.currentUses,
          expiresAt: affiliateToken.expiresAt?.toISOString()
        },
        affiliateUser: {
          id: affiliateToken.creator.id,
          username: affiliateToken.creator.username,
          // Le nom civil ne sort JAMAIS d'une porte publique (RGPD art. 5(1)(c), 25(2) ;
          // conformité H-1) : les champs restent — un ancien client les décode —, à `null`.
          // Ce que l'invité voit est le nom d'affichage et le pseudo, que le parrain a choisis.
          firstName: null,
          lastName: null,
          displayName: affiliateToken.creator.displayName,
          avatar: inviter.avatar,
          banner: inviter.banner
        }
      });
    } catch (error) {
      logger.error('Erreur validation token', error as Error);
      return sendInternalError(reply, 'Erreur lors de la validation du token');
    }
  });

  /**
   * POST /affiliate/track-visit
   * Track an affiliate link visit for conversion tracking
   */
  fastify.post('/affiliate/track-visit', {
    schema: {
      description: 'Track a visit through an affiliate link. Creates a session that can be converted to a full referral when the visitor signs up. This allows tracking even if signup does not happen immediately. Returns a session key to associate the visitor with the token. No authentication required (public endpoint).',
      tags: ['affiliate'],
      summary: 'Track affiliate visit',
      body: {
        type: 'object',
        required: ['token'],
        properties: {
          token: {
            type: 'string',
            description: 'Affiliate token code from the referral link'
          },
          visitorData: {
            type: 'object',
            description: 'Optional visitor metadata for analytics',
            properties: {
              ipAddress: { type: 'string', description: 'Visitor IP address' },
              userAgent: { type: 'string', description: 'Browser user agent' },
              referrer: { type: 'string', description: 'HTTP referrer URL' },
              country: { type: 'string', description: 'Visitor country code' },
              language: { type: 'string', description: 'Browser language preference' }
            }
          }
        }
      },
      response: {
        200: {
          description: 'Visit tracked successfully',
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: {
              type: 'object',
              properties: {
                sessionKey: {
                  type: 'string',
                  description: 'Unique session key to associate future signup with this visit'
                }
              }
            }
          }
        },
        400: {
          description: 'Bad request - invalid token or tracking failed',
          ...errorResponseSchema
        },
        500: {
          description: 'Internal server error',
          ...errorResponseSchema
        }
      }
    }
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const body = trackVisitSchema.parse(request.body);
      const { token, visitorData } = body;

      // L'adresse et le navigateur ENREGISTRÉS sont ceux de la requête : le
      // corps ne fait que les prétendre (`request.ip` est l'appelant depuis
      // que `trustProxy` est posé, #4137).
      const userAgent = request.headers['user-agent'];
      const result = await AffiliateTrackingService.trackAffiliateVisit(fastify.prisma, token, {
        ...visitorData,
        ipAddress: request.ip,
        userAgent: typeof userAgent === 'string' ? userAgent : undefined,
      });

      if (result.success) {
        creditAffiliateVisit(request, result.data.affiliateUserId, token);
        return sendSuccess(reply, { sessionKey: result.data.sessionKey });
      } else {
        return sendBadRequest(reply, result.error);
      }
    } catch (error) {
      logger.error('Erreur tracking visite', error as Error);
      return sendInternalError(reply, 'Erreur lors du tracking de la visite');
    }
  });

  /**
   * POST /affiliate/register
   * Create affiliate relationship when user signs up
   */
  fastify.post('/affiliate/register', {
    // La relation de parrainage porte désormais sur l'APPELANT, pas sur un
    // identifiant fourni dans le corps. Sans cette garde, un anonyme forçait
    // une relation d'ami acceptée entre le créateur d'un jeton et n'importe
    // quel utilisateur, puis lisait les données de la victime via
    // /affiliate/stats. Le client appelle cette route juste après
    // l'inscription, une fois son jeton reçu : il peut donc s'authentifier.
    onRequest: [(req: FastifyRequest, rep: FastifyReply) => fastify.authenticate(req, rep)],
    schema: {
      description: 'Convert an affiliate visit into a confirmed referral relationship when a user signs up. Links the CALLER to the affiliate who shared the token. Authentication required: the referred user is always the authenticated caller.',
      tags: ['affiliate'],
      summary: 'Register affiliate referral',
      body: {
        type: 'object',
        required: ['token', 'referredUserId'],
        properties: {
          token: {
            type: 'string',
            description: 'Affiliate token code from the referral link'
          },
          referredUserId: {
            type: 'string',
            description: 'ID of the newly registered user being referred'
          },
          sessionKey: {
            type: 'string',
            description: 'Optional session key from track-visit to link with prior tracking data'
          }
        }
      },
      response: {
        200: {
          description: 'Affiliate relationship created successfully',
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            // `{ type: 'object' }` sans `properties` sérialise en `{}` :
            // `additionalProperties: false` est le défaut de
            // fast-json-stringify. Les deux sorties de
            // `AffiliateTrackingService.convertAffiliateVisit` (relation neuve
            // et relation préexistante) rendent la même paire.
            data: {
              type: 'object',
              description: 'Created affiliate relationship details',
              properties: {
                id: { type: 'string', description: 'Affiliate relation ID' },
                status: { type: 'string', description: 'Relation status' }
              }
            }
          }
        },
        400: {
          description: 'Bad request - invalid token or registration failed',
          ...errorResponseSchema
        },
        500: {
          description: 'Internal server error',
          ...errorResponseSchema
        }
      }
    }
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const body = registerAffiliateSchema.parse(request.body);
      const { token, sessionKey } = body;

      // `referredUserId` du corps est IGNORÉ : le référé est l'appelant
      // authentifié, et lui seul. C'est ce qui empêche de forger une relation
      // vers un tiers. Le champ reste accepté par le schéma pour ne pas casser
      // les clients existants, mais il n'a plus aucun effet.
      const authContext = (request as UnifiedAuthRequest).authContext;
      const referredUserId = authContext?.userId;

      if (!referredUserId) {
        return sendUnauthorized(reply, 'Authentication required');
      }

      const result = await AffiliateTrackingService.convertAffiliateVisit(
        fastify.prisma,
        token,
        referredUserId,
        sessionKey,
        affiliateReferralAnnouncer({ prisma: fastify.prisma, relay: linkActivityRelayOf(fastify) }),
        affiliateFriendshipAnnouncer(fastify)
      );

      if (result.success) {
        return sendSuccess(reply, result.data);
      } else {
        return sendBadRequest(reply, result.error);
      }
    } catch (error) {
      logger.error('Erreur enregistrement affiliation', error as Error);
      return sendInternalError(reply, 'Erreur lors de la création de la relation d\'affiliation');
    }
  });

  /**
   * POST /affiliate/click/:token
   * Track a click on an affiliate link (no auth required)
   */
  fastify.post('/affiliate/click/:token', {
    schema: {
      description: 'Record a click on a public affiliate link. Increments the click counter for the token. No authentication required (public endpoint for landing pages).',
      tags: ['affiliate'],
      summary: 'Track affiliate link click',
      params: {
        type: 'object',
        required: ['token'],
        properties: {
          token: {
            type: 'string',
            description: 'Affiliate token code'
          }
        }
      },
      response: {
        200: {
          description: 'Click tracked successfully',
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: {
              type: 'object',
              properties: {
                tracked: { type: 'boolean', example: true }
              }
            }
          }
        },
        404: {
          description: 'Affiliate token not found or inactive',
          ...errorResponseSchema
        },
        500: {
          description: 'Internal server error',
          ...errorResponseSchema
        }
      }
    }
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const params = z.object({ token: z.string() }).parse(request.params);
      const { token } = params;

      const affiliateToken = await fastify.prisma.affiliateToken.findFirst({
        where: { token, isActive: true },
      });

      if (!affiliateToken) {
        return sendNotFound(reply, 'Token d\'affiliation non trouvé ou inactif');
      }

      await fastify.prisma.affiliateToken.update({
        where: { id: affiliateToken.id },
        data: { clickCount: { increment: 1 } },
      });

      creditAffiliateVisit(request, affiliateToken.createdBy, token);

      return sendSuccess(reply, { tracked: true });
    } catch (error) {
      logger.error('Erreur tracking clic affiliation', error as Error);
      return sendInternalError(reply, 'Erreur lors du tracking du clic');
    }
  });

  /**
   * DELETE /affiliate/tokens/:id
   * Delete an affiliate token
   */
  fastify.delete('/affiliate/tokens/:id', {
    onRequest: [fastify.authenticate],
    schema: {
      description: 'Delete an affiliate token created by the authenticated user. Only the token creator can delete their own tokens. This permanently removes the token and prevents future use, but does not affect existing referral relationships.',
      tags: ['affiliate'],
      summary: 'Delete affiliate token',
      params: {
        type: 'object',
        required: ['id'],
        properties: {
          id: {
            type: 'string',
            description: 'Affiliate token ID to delete'
          }
        }
      },
      response: {
        200: {
          description: 'Affiliate token deleted successfully',
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true }
          }
        },
        401: {
          description: 'Authentication required',
          ...errorResponseSchema
        },
        404: {
          description: 'Token not found or user does not own this token',
          ...errorResponseSchema
        },
        500: {
          description: 'Internal server error',
          ...errorResponseSchema
        }
      }
    }
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const authContext = (request as UnifiedAuthRequest).authContext;
      if (!authContext || !authContext.isAuthenticated || !authContext.registeredUser) {
        return sendUnauthorized(reply, 'Authentication required');
      }

      const userId = authContext.userId;
      const params = z.object({ id: z.string() }).parse(request.params);
      const { id } = params;

      // Vérifier que l'utilisateur est le créateur du token
      const affiliateToken = await fastify.prisma.affiliateToken.findFirst({
        where: {
          id: id,
          createdBy: userId
        }
      });

      if (!affiliateToken) {
        return sendNotFound(reply, 'Token d\'affiliation non trouvé');
      }

      // Supprimer le token
      await fastify.prisma.affiliateToken.delete({
        where: { id: id }
      });

      return sendSuccess(reply, null);
    } catch (error) {
      logger.error('Erreur suppression token', error as Error);
      return sendInternalError(reply, 'Erreur lors de la suppression du token');
    }
  });
}

import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { logError } from '../../utils/logger';
import { sendPaginatedSuccess, sendInternalError } from '../../utils/response.js';
import {
  type MessageListQuery,
  type CommunityListQuery,
  type TranslationListQuery
} from './types';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { attachmentSocketSelect, MESSAGE_ATTACHMENT_ORDER } from '../../services/attachments/attachmentIncludes';
import { servedAttachmentTranslations } from '../../services/attachments/servedAttachmentTranslations';
import { UnifiedAuthRequest } from '../../middleware/auth';
import { validatePagination } from '../../utils/pagination';
import { requirePermission, withAudit } from '../../middleware/authorize';
import { requireReasonUnlessSovereign } from '../../middleware/sovereign-reason';
import { registerContentShareLinkRoutes } from './content-share-links';
// #4333 bonus, #4384, unifié #7070 — cette route est une liste
// PLATEFORME-ENTIÈRE, pas un contexte qui gate déjà la protection en amont :
// elle sélectionne `attachmentSocketSelect` (#7014), littéralement la forme du
// canal socket, plutôt qu'une union locale de `attachmentMediaSelect` (SANS
// drapeau de sécurité, son doc-comment le dit) et `attachmentProtectionSelect`.
// TEXTE (`messageProtectionSelect` et consorts) vit à côté, dans
// `routes/admin/media-protection.ts` depuis #4388.
import {
  messageProtectionSelect,
  messageContentProtectionSelect,
  mediaAttachmentIsProtected,
  messageContentIsProtected,
  type MessageProtectionContext
} from './media-protection';
import { withOrphanedSenderRepair } from '../../services/messaging/withOrphanedSenderRepair';
import { activeMembers, communitiesByActivity, servedCommunity } from '../../services/community-activity-reads';

/**
 * Plafond de SCAN de `GET /admin/translations` (#4165).
 *
 * Le pas de pagination de cette route est la TRADUCTION — une ligne par couple
 * message × langue cible, aplatie depuis la colonne JSON `Message.translations`
 * — et non le message. Un `skip`/`take` posé sur `message.findMany` ne peut donc
 * PAS servir la fenêtre demandée : il décalerait une seconde fois un `offset`
 * déjà appliqué au tableau aplati, et les pages 2+ sauteraient des lignes.
 *
 * Ce qui est borné ici est donc le SCAN, pas la page. Le plafond est volontairement
 * généreux : en deçà, `total` reste le VRAI compte des traductions filtrées et la
 * route répond exactement comme avant ; au-delà, la troncature est DÉCLARÉE par
 * `hasMore` plutôt que passée sous silence. Ce qui disparaît est le pire cas que
 * l'audit nomme — « TOUS les messages traduits », sans borne d'aucune sorte.
 */
const TRANSLATIONS_MESSAGE_SCAN_CAP = 5_000;

/**
 * Fenêtre lue par le chemin `?search=` de `GET /admin/messages` avant que le
 * prédicat de protection ne s'applique (#4387).
 *
 * Le même ordre de grandeur que le plafond des traductions, et pour la même
 * raison : le prédicat n'est pas exprimable en `where`, donc il faut charger
 * pour trancher. Au-delà de cette fenêtre, une ligne ancienne qui matche le
 * terme n'est pas servie — c'est une TRONCATURE, pas une fuite, et elle va
 * dans le sens prudent.
 */
const SEARCH_SCAN_CAP = 5_000;

/**
 * Lignes des deux listes d'administration de ce fichier.
 *
 * Elles étaient déclarées `data: { type: 'array', items: { type: 'object' } }`.
 * Sans `properties`, fast-json-stringify applique `additionalProperties: false`
 * par défaut et sérialise CHAQUE élément en `{}` — la liste sortait donc de la
 * bonne longueur, avec sa pagination juste, et toutes ses lignes vides. C'est
 * la forme la plus trompeuse de ce défaut : une réponse valide en apparence.
 *
 * Les deux tableaux de bord web qui les lisent (`admin.service.ts`) rendaient
 * donc des rangées sans contenu.
 *
 * Source de vérité de la forme : le `select` Prisma de chaque handler, dont la
 * valeur part telle quelle dans `sendPaginatedSuccess`.
 */
const adminMessageRowSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    content: { type: 'string', nullable: true },
    // #4384 — le FAIT qu'une ligne soit amputée, jamais le MÉCANISME qui l'a
    // décidé : les six drapeaux (`isViewOnce`, `isBlurred`, `effectFlags`,
    // `expiresAt`, `isEncrypted`, `encryptionMode`) sont retirés à la SOURCE,
    // dans le `map` du handler. Sans cette ligne, fast-json-stringify
    // éjecterait `isProtected` et la liste rendrait un `content: null` que
    // rien ne distingue d'un message vide.
    isProtected: { type: 'boolean' },
    messageType: { type: 'string', nullable: true },
    originalLanguage: { type: 'string', nullable: true },
    isEdited: { type: 'boolean', nullable: true },
    createdAt: { type: 'string', format: 'date-time' },
    sender: {
      type: 'object',
      nullable: true,
      properties: {
        id: { type: 'string' },
        userId: { type: 'string', nullable: true },
        displayName: { type: 'string', nullable: true },
        avatar: { type: 'string', nullable: true },
        type: { type: 'string', nullable: true },
        language: { type: 'string', nullable: true },
        user: {
          type: 'object',
          nullable: true,
          properties: {
            id: { type: 'string' },
            username: { type: 'string', nullable: true },
            displayName: { type: 'string', nullable: true },
            firstName: { type: 'string', nullable: true },
            lastName: { type: 'string', nullable: true },
            avatar: { type: 'string', nullable: true }
          }
        }
      }
    },
    conversation: {
      type: 'object',
      nullable: true,
      properties: {
        id: { type: 'string' },
        identifier: { type: 'string', nullable: true },
        title: { type: 'string', nullable: true },
        type: { type: 'string', nullable: true }
      }
    },
    attachments: {
      type: 'array',
      items: {
        type: 'object',
        // `attachmentMediaSelect` porte une quinzaine de champs et évolue avec
        // le pipeline média. Une pièce jointe est ici une donnée d'inspection,
        // pas un contrat client : `additionalProperties: true` la laisse
        // passer entière plutôt que de figer une copie qui dériverait.
        additionalProperties: true
      }
    },
    _count: {
      type: 'object',
      properties: { replies: { type: 'number' } }
    }
  }
} as const;

const adminCommunityRowSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    identifier: { type: 'string', nullable: true },
    name: { type: 'string', nullable: true },
    description: { type: 'string', nullable: true },
    avatar: { type: 'string', nullable: true },
    banner: { type: 'string', nullable: true },
    isPrivate: { type: 'boolean', nullable: true },
    isActive: { type: 'boolean', nullable: true },
    deletedAt: { type: 'string', format: 'date-time', nullable: true },
    createdAt: { type: 'string', format: 'date-time' },
    updatedAt: { type: 'string', format: 'date-time', nullable: true },
    creator: {
      type: 'object',
      nullable: true,
      properties: {
        id: { type: 'string' },
        username: { type: 'string', nullable: true },
        displayName: { type: 'string', nullable: true },
        avatar: { type: 'string', nullable: true }
      }
    },
    // #8876 — `members` ne compte plus que les membres ACTIFS : l'ancien compte
    // incluait les départs (`leftAt`), donc annonçait plus de monde que la
    // communauté n'en a. Les deux compteurs nommés ci-dessous disent la même
    // chose sans qu'il faille connaître cette subtilité.
    _count: {
      type: 'object',
      properties: {
        members: { type: 'number' },
        Conversation: { type: 'number' }
      }
    },
    activeMemberCount: { type: 'number' },
    conversationCount: { type: 'number' }
  }
} as const;

// Middleware d'autorisation admin
// `requireAdmin` était une garde LOCALE : elle rejouait une liste de rôles en dur
// (#4153). Elle nomme désormais la permission qu'elle exige, et la matrice
// décide — un seul endroit où lire la loi, un seul où la changer.
const requireAdmin = requirePermission('canAccessAdmin');

/**
 * Lire les messages de TOUTES les conversations laisse la même empreinte que la lecture d'UNE seule
 * (`conversation-messages-sovereign.ts`) : motif écrit sauf pour le rang souverain, et une trace. La modération y a
 * accès par décision (#4384, #4387).
 */
const motifDeLecture = requireReasonUnlessSovereign({ source: 'querystring', min: 10 });
const motifDeLectureSchema = {
  type: 'string',
  description: 'Motif écrit de la lecture (10 caractères minimum ; facultatif pour le rang souverain), consigné dans AdminAuditLog',
} as const;

const tracerLecture = (request: FastifyRequest, action: string): Promise<void> =>
  withAudit(request, {
    action,
    entity: 'Message',
    entityId: (request as UnifiedAuthRequest).authContext.registeredUser.id,
    reason: (request.query as { reason?: string }).reason,
    changes: request.query,
  });

export async function registerContentRoutes(fastify: FastifyInstance) {
  // Gestion des messages - Liste avec pagination
  fastify.get('/messages', {
    onRequest: [fastify.authenticate, requireAdmin, requirePermission('canModerateContent')],
    preHandler: [motifDeLecture],
    schema: {
      description: 'Get paginated list of messages with filtering by content, type, and time period. Requires canModerateContent and a written reason; each read is audited.',
      tags: ['admin'],
      summary: 'List messages with pagination',
      security: [{ bearerAuth: [] }],
      querystring: {
        type: 'object',
        properties: {
          offset: { type: 'string', description: 'Pagination offset', default: '0' },
          limit: { type: 'string', description: 'Pagination limit (max 100)', default: '20' },
          search: { type: 'string', description: 'Search in message content' },
          type: { type: 'string', description: 'Filter by message type' },
          period: { type: 'string', enum: ['today', 'week', 'month'], description: 'Filter by time period' },
          reason: motifDeLectureSchema
        }
      },
      response: {
        200: {
          description: 'Messages list successfully retrieved',
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: { type: 'array', items: adminMessageRowSchema },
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
        400: errorResponseSchema,
        401: errorResponseSchema,
        403: errorResponseSchema,
        500: errorResponseSchema
      }
    }
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      /* istanbul ignore next -- Fastify schema applies defaults; destructuring defaults never reached */
      const { offset = '0', limit = '20', search, type, period } = request.query as MessageListQuery;
      const { offset: offsetNum, limit: limitNum } = validatePagination(offset, limit);

      // Construire les filtres
      const where: any = { deletedAt: null };

      if (search) {
        where.content = { contains: search, mode: 'insensitive' };
      }

      if (type) {
        where.messageType = type;
      }

      // Filtre par periode
      if (period) {
        let startDate = new Date();

        switch (period) {
          case 'today':
            startDate.setHours(0, 0, 0, 0);
            break;
          case 'week':
            startDate.setDate(startDate.getDate() - 7);
            break;
          case 'month':
            startDate.setDate(startDate.getDate() - 30);
            break;
        }

        where.createdAt = { gte: startDate };
      }

      // #4387 — ARBITRAGE (a) : la recherche ne matche plus le contenu d'un
      // message PROTÉGÉ.
      //
      // #4384 a fermé la LECTURE du texte protégé ; le filtre `?search=`
      // interrogeait toujours la colonne brute. Un modérateur ne pouvait plus
      // lire un message à vue unique, mais pouvait le deviner terme à terme en
      // observant si la ligne apparaît — quelques dizaines de requêtes sur un
      // code ou un montant. Ce n'est pas la charge qui fuyait, c'est
      // l'APPARTENANCE de la ligne à la page : la forme exacte que le dépôt
      // connaît sous « une SÉLECTION qui dépend du champ révèle autant que le
      // champ » (§ visibilité de la présence), jamais portée au contenu.
      //
      // Le prédicat de protection n'est pas exprimable en `where` — il porte
      // un ET binaire (`effectFlags & 6`) et un `expiresAt` relatif à
      // l'instant. Sur le chemin AVEC recherche on charge donc une fenêtre
      // bornée, on retire les protégées, et on pagine sur ce qui RESTE :
      // `total` compte les lignes servies, jamais les lignes trouvées. Le
      // chemin SANS recherche garde sa pagination en base — inchangé.
      //
      // Pourquoi (a) et pas (b) « assumer et tracer » : un oracle tracé reste
      // un oracle. La trace le rend attribuable APRÈS coup, elle ne rend pas
      // le secret à son auteur. Et (c) — réserver la recherche au rang
      // souverain — casse un usage de modération légitime pour fermer un trou
      // que (a) ferme sans rien retirer à personne.
      //
      // Ce que (a) COÛTE, et qui est assumé : une ligne protégée dont le texte
      // contient le terme cherché ne remonte plus. Elle reste atteignable sans
      // `?search=`, ce qui est exactement la promesse du masquage sans
      // effacement — la ligne se CONSTATE, son texte ne se lit pas.
      let wherePage: any = where;
      if (search) {
        const trouves = await fastify.prisma.message.findMany({
          where,
          select: {
            id: true,
            ...messageProtectionSelect,
            ...messageContentProtectionSelect,
          },
          orderBy: { createdAt: 'desc' },
          take: SEARCH_SCAN_CAP,
        });
        const servables = trouves.filter((m) => !messageContentIsProtected(m)).map((m) => m.id);
        // Restreindre par ID plutôt que par contenu, dans un objet NEUF :
        // muter `where` après l'avoir passé à la première requête le
        // changerait rétroactivement pour quiconque en garde la référence —
        // un double de test capture la RÉFÉRENCE, pas un instantané, et un
        // témoin voisin l'a vu tout de suite. La pagination en base porte
        // ainsi sur l'ensemble déjà filtré.
        const { content: _termeRecherche, ...sansContenu } = where;
        wherePage = { ...sansContenu, id: { in: servables } };
      }

      // Cette liste n'est bornée à AUCUNE conversation (`wherePage` filtre par
      // date/statut/recherche, jamais par `conversationId`) : la portée de la
      // réparation se DÉCOUVRE en rejouant le même `where`/`orderBy`/pagination
      // avec un `select` sûr — jamais `sender` — plutôt que d'être connue
      // d'avance (#6516).
      const discoverContentPageConversationIds = async (): Promise<readonly string[]> => {
        const rows = await fastify.prisma.message.findMany({
          where: wherePage,
          select: { conversationId: true },
          orderBy: { createdAt: 'desc' },
          skip: offsetNum,
          take: limitNum
        });
        return [...new Set(rows.map((row) => row.conversationId))];
      };
      const [messages, totalCount] = await withOrphanedSenderRepair(
        { prisma: fastify.prisma, conversationIds: discoverContentPageConversationIds },
        () =>
      Promise.all([
        fastify.prisma.message.findMany({
          where: wherePage,
          select: {
            id: true,
            content: true,
            messageType: true,
            originalLanguage: true,
            isEdited: true,
            createdAt: true,
            ...messageProtectionSelect,
            // #4384, #4388 — le select ASSOCIÉ à `messageContentIsProtected`
            // (`media-protection.ts`), spreadé À CÔTÉ de celui du prédicat
            // MÉDIA : cette route juge les DEUX sur la même ligne (le texte du
            // message, et chacune de ses pièces jointes), donc charge les deux
            // selects. Chevauchement sans effet sur les quatre colonnes
            // communes (même clé, même valeur `true`) ; `isEncrypted` /
            // `encryptionMode` n'existent que dans celui-ci — sans eux
            // `messageContentIsProtected` répondrait « non protégé » sur un
            // message CHIFFRÉ.
            ...messageContentProtectionSelect,
            sender: {
              select: {
                id: true,
                userId: true,
                displayName: true,
                avatar: true,
                type: true,
                language: true,
                user: {
                  select: {
                    id: true,
                    username: true,
                    displayName: true,
                    firstName: true,
                    lastName: true,
                    avatar: true
                  }
                }
              }
            },
            conversation: {
              select: {
                id: true,
                identifier: true,
                title: true,
                type: true
              }
            },
            attachments: { select: attachmentSocketSelect, orderBy: MESSAGE_ATTACHMENT_ORDER },
            _count: {
              select: {
                replies: true
              }
            }
          },
          orderBy: { createdAt: 'desc' },
          skip: offsetNum,
          take: limitNum
        }),
        fastify.prisma.message.count({ where: wherePage })
      ])
      );

      // #4333 bonus — un média à vue unique / flouté / éphémère-expiré ne
      // sort plus entier par cette liste platefome-entière : même prédicat,
      // même forme que #4157 c.4 sur `GET /admin/users/:userId/media`. Les
      // cinq colonnes de protection du MESSAGE (`...messageProtectionSelect`
      // ci-dessus) ne servent qu'à ce calcul et ne sont pas déclarées dans
      // `adminMessageRowSchema` : elles sont retirées ici, à la SOURCE,
      // plutôt que laissées à une omission de schéma pour les taire.
      const data = messages.map((message) => {
        const {
          isViewOnce, isBlurred, effectFlags, expiresAt, deletedAt,
          isEncrypted, encryptionMode,
          attachments, ...rest
        } = message;
        const messageContext: MessageProtectionContext = { isViewOnce, isBlurred, effectFlags, expiresAt, deletedAt };
        // #4384, #4388 — le TEXTE, gardé par le prédicat PARTAGÉ
        // (`media-protection.ts`), au même régime que la lecture souveraine
        // qui l'applique à la même colonne. La ligne reste LISTÉE (auteur,
        // dates, conversation, nombre de pièces jointes) : un modérateur doit
        // pouvoir CONSTATER qu'un message existe. Seul son contenu tombe.
        const contenuProtege = messageContentIsProtected(message);
        return {
          ...rest,
          content: contenuProtege ? null : rest.content,
          isProtected: contenuProtege,
          attachments: attachments.map((attachment) => {
            const protege = mediaAttachmentIsProtected(attachment, messageContext);
            // Comme #4157 c.4 : seul `isProtected` sort, jamais les trois
            // drapeaux bruts qui l'ont décidé — la ligne annonce l'EFFET,
            // pas le mécanisme.
            const { isViewOnce: _iv, isBlurred: _ib, effectFlags: _ef, ...attachmentRest } = attachment;
            return {
              ...attachmentRest,
              fileUrl: protege ? null : attachment.fileUrl,
              thumbnailUrl: protege ? null : attachment.thumbnailUrl,
              // #4384 — ce qui partait À CÔTÉ des deux URL que #4333 a coupées.
              // `attachmentMediaSelect` porte le Prisme Linguistique et les
              // variantes d'image, et la ligne sort sous
              // `additionalProperties: true` : tout ce qui est chargé est
              // SERVI. Sur un vocal à vue unique, `transcription.text` EST le
              // message, et `translations[lang]` le redit dans toutes les
              // langues AVEC l'URL de sa piste TTS ; `imageVariants` porte les
              // URL WebP de la MÊME image en d'autres tailles — un contournement
              // direct de `fileUrl: null` — et `thumbHash` en rend une version
              // basse résolution sans réseau, soit la vignette que la ligne
              // au-dessus vient de retirer. `metadata` est libre par contrat
              // (EXIF, analyse IA) : on ferme, on ne parie pas.
              transcription: protege ? null : attachment.transcription,
              // #19672 — la piste sort sans son chemin disque (`path`), que la base garde.
              translations: protege ? null : servedAttachmentTranslations(attachment.translations),
              imageVariants: protege ? null : attachment.imageVariants,
              avifVariants: protege ? null : attachment.avifVariants,
              renditions: protege ? null : attachment.renditions,
              thumbHash: protege ? null : attachment.thumbHash,
              metadata: protege ? null : attachment.metadata,
              isProtected: protege
            };
          })
        };
      });

      await tracerLecture(request, 'ADMIN_MESSAGES_LISTED');

      return sendPaginatedSuccess(reply, data, {
        total: totalCount,
        limit: limitNum,
        offset: offsetNum,
        hasMore: offsetNum + messages.length < totalCount
      });

    } catch (error) {
      logError(fastify.log, 'Get admin messages error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  // Gestion des communautes - Liste avec pagination
  fastify.get('/communities', {
    // `canManageCommunities` est posée AU NIVEAU DE LA ROUTE (#8876) : le
    // gestionnaire la relisait seul, ce que `admin-route-level-guard` ne voit pas.
    onRequest: [fastify.authenticate, requireAdmin, requirePermission('canManageCommunities')],
    schema: {
      description: 'Get paginated list of communities with filtering options. Requires canManageCommunities permission.',
      tags: ['admin'],
      summary: 'List communities with pagination',
      security: [{ bearerAuth: [] }],
      querystring: {
        type: 'object',
        properties: {
          offset: { type: 'string', description: 'Pagination offset', default: '0' },
          limit: { type: 'string', description: 'Pagination limit (max 100)', default: '20' },
          search: { type: 'string', description: 'Search by name, identifier, description' },
          isPrivate: { type: 'string', enum: ['true', 'false'], description: 'Filter by privacy status' },
          isActive: { type: 'string', enum: ['true', 'false'], description: 'Filter by activation (a deactivated community is hidden from every public reader)' },
          sort: { type: 'string', enum: ['createdAt', 'name'], description: 'createdAt (default) or name' },
          order: { type: 'string', enum: ['asc', 'desc'], description: 'desc (default) or asc' }
        }
      },
      response: {
        200: {
          description: 'Communities list successfully retrieved',
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: { type: 'array', items: adminCommunityRowSchema },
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
        401: errorResponseSchema,
        403: errorResponseSchema,
        500: errorResponseSchema
      }
    }
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      /* istanbul ignore next -- Fastify schema applies defaults; destructuring defaults never reached */
      const { offset = '0', limit = '20', search, isPrivate, isActive, sort, order } = request.query as CommunityListQuery;
      const { offset: offsetNum, limit: limitNum } = validatePagination(offset, limit);

      // Construire les filtres
      const where: any = {};

      if (search) {
        where.OR = [
          { name: { contains: search, mode: 'insensitive' } },
          { identifier: { contains: search, mode: 'insensitive' } },
          { description: { contains: search, mode: 'insensitive' } }
        ];
      }

      if (isPrivate !== undefined) {
        where.isPrivate = isPrivate === 'true';
      }

      if (isActive !== undefined) {
        where.AND = [communitiesByActivity(isActive === 'true')];
      }

      const direction = order === 'asc' ? 'asc' : 'desc';

      const [rows, totalCount] = await Promise.all([
        fastify.prisma.community.findMany({
          where,
          select: {
            id: true,
            identifier: true,
            name: true,
            description: true,
            avatar: true,
            banner: true,
            isPrivate: true,
            deletedAt: true,
            createdAt: true,
            updatedAt: true,
            creator: {
              select: {
                id: true,
                username: true,
                displayName: true,
                avatar: true
              }
            },
            _count: {
              select: {
                // Les membres ACTIFS seulement : `members` comptait aussi les
                // départs (#8876).
                members: { where: activeMembers },
                Conversation: true
              }
            }
          },
          orderBy: sort === 'name'
            ? [{ name: direction }, { id: direction }]
            : [{ createdAt: direction }, { id: direction }],
          skip: offsetNum,
          take: limitNum
        }),
        fastify.prisma.community.count({ where })
      ]);

      const communities = rows.map((row) => ({
        ...servedCommunity(row),
        activeMemberCount: row._count.members,
        conversationCount: row._count.Conversation
      }));

      return sendPaginatedSuccess(reply, communities, {
        total: totalCount,
        limit: limitNum,
        offset: offsetNum,
        hasMore: offsetNum + communities.length < totalCount
      });

    } catch (error) {
      logError(fastify.log, 'Get admin communities error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  // Gestion des traductions - Liste avec pagination
  fastify.get('/translations', {
    onRequest: [fastify.authenticate, requireAdmin, requirePermission('canManageTranslations')],
    preHandler: [motifDeLecture],
    schema: {
      description: 'Get paginated list of message translations with filtering by source/target language and time period. Requires canManageTranslations and a written reason; each read is audited.',
      tags: ['admin'],
      summary: 'List translations with pagination',
      security: [{ bearerAuth: [] }],
      querystring: {
        type: 'object',
        properties: {
          offset: { type: 'string', description: 'Pagination offset', default: '0' },
          limit: { type: 'string', description: 'Pagination limit (max 100)', default: '20' },
          sourceLanguage: { type: 'string', description: 'Filter by source language code' },
          targetLanguage: { type: 'string', description: 'Filter by target language code' },
          period: { type: 'string', enum: ['today', 'week', 'month'], description: 'Filter by time period' },
          reason: motifDeLectureSchema
        }
      },
      response: {
        200: {
          description: 'Translations list successfully retrieved',
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: { type: 'array', items: { type: 'object', additionalProperties: true } },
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
        400: errorResponseSchema,
        401: errorResponseSchema,
        403: errorResponseSchema,
        500: errorResponseSchema
      }
    }
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      /* istanbul ignore next -- Fastify schema applies defaults; destructuring defaults never reached */
      const { offset = '0', limit = '20', sourceLanguage, targetLanguage, period } = request.query as TranslationListQuery;
      const { offset: offsetNum, limit: limitNum } = validatePagination(offset, limit);

      // `deletedAt: null` — le même régime que partout ailleurs (#4386).
      // Ce `where` partait NU : `GET /admin/translations` servait le texte
      // d'un message SUPPRIMÉ, en clair et dans les deux langues, alors que sa
      // jumelle `GET /admin/messages`, trente lignes plus haut dans ce fichier,
      // porte ce filtre depuis toujours. Aucune finalité de traduction ne
      // demande de relire un message effacé.
      const where: any = { deletedAt: null };

      if (sourceLanguage) {
        where.originalLanguage = sourceLanguage;
      }

      // Filtre par periode
      if (period) {
        let startDate = new Date();

        switch (period) {
          case 'today':
            startDate.setHours(0, 0, 0, 0);
            break;
          case 'week':
            startDate.setDate(startDate.getDate() - 7);
            break;
          case 'month':
            startDate.setDate(startDate.getDate() - 30);
            break;
        }

        where.createdAt = { gte: startDate };
      }

      // Récupérer messages avec translations (JSON)
      const translationsWhere = { ...where, translations: { not: null } };
      // Même motif que `GET /admin/messages` juste au-dessus : aucune
      // conversation connue d'avance, la portée se DÉCOUVRE (#6516).
      const messages = await withOrphanedSenderRepair(
        {
          prisma: fastify.prisma,
          conversationIds: async () => {
            const rows = await fastify.prisma.message.findMany({
              where: translationsWhere,
              select: { conversationId: true },
              orderBy: { createdAt: 'desc' },
              take: TRANSLATIONS_MESSAGE_SCAN_CAP
            });
            return [...new Set(rows.map((row) => row.conversationId))];
          }
        },
        () =>
          fastify.prisma.message.findMany({
            where: translationsWhere,
            select: {
              id: true,
              content: true,
              originalLanguage: true,
              translations: true,
              createdAt: true,
              // Le select ASSOCIÉ à `messageContentIsProtected` (#4388). Sans lui,
              // le prédicat répondrait « non protégé » sur TOUT message : un champ
              // de protection présent au modèle et absent de la requête est un
              // piège armé — la garde ne PEUT pas s'appliquer, même écrite.
              ...messageContentProtectionSelect,
              sender: {
                select: {
                  id: true,
                  userId: true,
                  displayName: true,
                  user: { select: { username: true } }
                }
              },
              conversation: {
                select: {
                  id: true,
                  identifier: true,
                  title: true
                }
              }
            },
            orderBy: { createdAt: 'desc' },
            take: TRANSLATIONS_MESSAGE_SCAN_CAP
          })
      );

      // Le scan a-t-il été tronqué ? Si oui, `total` ne compte que la fenêtre
      // lue et `hasMore` doit le dire — il ne peut alors qu'être trop prudent,
      // jamais trop optimiste.
      const scanTronque = messages.length === TRANSLATIONS_MESSAGE_SCAN_CAP;

      // "Dé-normaliser" le JSON translations vers array plat
      interface FlatTranslation {
        id: string;
        messageId: string;
        sourceLanguage: string;
        targetLanguage: string;
        translatedContent: string;
        translationModel: string;
        confidenceScore: number | null;
        createdAt: Date;
        message: {
          id: string;
          content: string;
          originalLanguage: string;
          sender: any;
          conversation: any;
        };
      }

      const allTranslations: FlatTranslation[] = [];

      // **ARBITRAGE (b) : une ligne dont le message est PROTÉGÉ n'entre pas
      // dans la console** (#4386) — vue unique, flou, éphémère expiré, chiffré.
      //
      // L'option (a) — masquer le texte et garder la ligne — est la forme
      // retenue par #4333 et #4384 sur `/admin/messages`. Elle ne convient pas
      // ICI, et la raison tient à ce que chaque console sert à faire : on
      // MODÈRE une ligne sans la lire (un signalement, un auteur, une date
      // suffisent), on ne peut pas JUGER une traduction sans les deux textes.
      // Une ligne de console de traduction sans son texte est inexploitable —
      // ni la qualité ni la correction ne sont possibles. Le masquage y vide
      // la feature de son sens au lieu de la préserver.
      //
      // (b) est aussi la réponse honnête à la finalité : on ne traduit pas ce
      // qu'on n'a pas le droit de lire.
      //
      // Conséquence ASSUMÉE, écrite pour qu'on ne la redécouvre pas : la
      // console SOUS-DÉCLARE, sans le dire. Un indicateur « N lignes écartées »
      // demanderait d'étendre `ResponseMeta` — un type PARTAGÉ par toute l'API
      // — pour le besoin d'une seule route, et personne n'a mesuré que la
      // console en avait besoin. Il viendra le jour où quelqu'un le demandera,
      // pas avant.
      messages.forEach(msg => {
        if (messageContentIsProtected(msg)) return;
        const translations = msg.translations as unknown as Record<string, any>;
        if (translations) {
          Object.entries(translations).forEach(([targetLang, transData]: [string, any]) => {
            allTranslations.push({
              id: `${msg.id}-${targetLang}`,
              messageId: msg.id,
              sourceLanguage: msg.originalLanguage || 'unknown',
              targetLanguage: targetLang,
              translatedContent: transData.text,
              translationModel: transData.translationModel,
              confidenceScore: transData.confidenceScore ?? null,
              createdAt: transData.createdAt || msg.createdAt,
              message: {
                id: msg.id,
                content: msg.content,
                originalLanguage: msg.originalLanguage,
                sender: msg.sender,
                conversation: msg.conversation
              }
            });
          });
        }
      });

      // Apply targetLanguage filter in-memory (translations are stored as JSON keys)
      const filteredTranslations = targetLanguage
        ? allTranslations.filter(t => t.targetLanguage === targetLanguage)
        : allTranslations;

      // Appliquer pagination sur le array plat
      const totalCount = filteredTranslations.length;
      const paginatedTranslations = filteredTranslations.slice(offsetNum, offsetNum + limitNum);

      await tracerLecture(request, 'ADMIN_TRANSLATIONS_LISTED');

      return sendPaginatedSuccess(reply, paginatedTranslations.map(translation => ({
        id: translation.id,
        sourceLanguage: translation.sourceLanguage,
        targetLanguage: translation.targetLanguage,
        translatedContent: translation.translatedContent,
        translationModel: translation.translationModel,
        confidenceScore: translation.confidenceScore,
        createdAt: translation.createdAt,
        message: /* istanbul ignore next -- message is always set in allTranslations.push above */ translation.message ? {
          id: translation.message.id,
          content: translation.message.content,
          originalLanguage: translation.message.originalLanguage,
          originalContent: translation.message.content,
          sender: translation.message.sender,
          conversation: translation.message.conversation
        } : null
      })), {
        total: totalCount,
        limit: limitNum,
        offset: offsetNum,
        hasMore: scanTronque || offsetNum + paginatedTranslations.length < totalCount
      });

    } catch (error) {
      logError(fastify.log, 'Get admin translations error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  // Les deux portes des LIENS DE PARTAGE — la liste, et le geste souverain
  // qui en révèle le secret — vivent désormais dans
  // `content-share-links.ts`, une unité nommable à part entière (#4284,
  // budget de taille des fichiers de routes). Elles ont été choisies parce
  // qu'elles ne lisent AUCUN `Message` : leur départ laisse intact le
  // décompte de `personal-history-hiding-surface-guard` pour ce fichier.
  registerContentShareLinkRoutes(fastify);
}

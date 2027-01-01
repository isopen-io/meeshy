/**
 * Les communautés vues par l'administration (#8876, § 6.5) : la fiche, ses
 * membres, et le geste d'activation.
 *
 * `GET /admin/communities` (la liste) vit dans `admin/content.ts`, étendue par le
 * même lot ; ce module porte ce qu'une LISTE ne peut pas dire : qui la dirige,
 * combien y sont encore, ce qu'elle contient, et le geste qui la retire du monde.
 *
 * ## Les portes
 *
 * Partout `canAccessAdmin` ET `canManageCommunities` — BIGBOSS, ADMIN,
 * MODERATOR. AUDIT passe la première et pas la seconde : il lit l'administration,
 * il ne gère pas les communautés. Posées AU NIVEAU DE LA ROUTE.
 *
 * ## Désactiver n'est pas supprimer
 *
 * `isActive: false` + `deletedAt` : la ligne, ses membres, ses conversations et
 * ses publications restent. Ce que le geste change est ce que LES LECTEURS
 * PUBLICS servent — la communauté disparaît de la liste, de la recherche, de
 * « mes communautés », son détail répond 404 et plus personne ne la rejoint
 * (`routes/communities/*`, même lot : sans cela le geste serait inerte). Les
 * conversations de la communauté ne sont PAS touchées : retirer une
 * communauté ne doit pas fermer la porte des gens qui y parlent.
 *
 * Réactiver remet `deletedAt` à `null`. Un geste qui ne change rien (déjà dans
 * l'état demandé) ne produit ni écriture ni trace : le journal dit ce qui s'est
 * passé, pas ce qu'on a demandé.
 *
 * ## Le rang d'administration (BIGBOSS, ADMIN) et ce que MODERATOR ne reçoit pas
 *
 * MODERATOR gère les communautés, il n'inventorie pas les conversations : la liste des
 * conversations de la communauté (titres, identifiants, activité, tailles) n'est servie
 * qu'au rang d'administration — la fiche rend `conversations: []` aux autres et garde
 * `conversationCount`, un chiffre. Rendre une communauté privée ou publique change qui
 * peut la lire : ce geste est réservé au même rang (403 sinon, avant toute écriture).
 * Désactiver et réactiver restent ouverts à MODERATOR, c'est un geste de modération.
 *
 * ## Ce qui ne part pas
 *
 * Un membre n'est servi que par son identité publique (`A`) : jamais sa
 * présence, ses coordonnées, son rôle GLOBAL.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import { OBJECT_ID_PATTERN } from '@meeshy/shared/utils/object-id';
import { requirePermission, withAudit } from '../../middleware/authorize';
import { requireReasonUnlessSovereign } from '../../middleware/sovereign-reason';
import { adminViewer } from './oversight-viewer';
import { conversationActiveMemberCountSelect } from '../conversations/utils/active-member-count';
import { validatePagination } from '../../utils/pagination';
import { logError } from '../../utils/logger';
import {
  sendBadRequest,
  sendForbidden,
  sendInternalError,
  sendNotFound,
  sendPaginatedSuccess,
  sendSuccess,
} from '../../utils/response';
import { ADMIN_PERSON_SELECT } from './oversight-people';
import { NOT_DELETED } from '../../services/posts/softDelete';
import { admitSalonOccupants, closeSalonsAfterSwitch, isBecomingGuarded } from '../../services/conversations/communitySalonAdoption';
import { scheduleCommunityUpdatedBroadcastFrom } from '../../services/community-updated-broadcast';
import { communityMemberAnnouncerFrom } from '../../services/community-member-broadcast';
import { readCommunityDeletedAudience, scheduleCommunityDeletedBroadcastFrom, servedCommunityDeletedAudience } from '../../services/community-deleted-broadcast';
import {
  booleen,
  chaine,
  chaineNulle,
  dateNulle,
  dateServie,
  enveloppe,
  enveloppePaginee,
  nombre,
  personneSchema,
  reponsesEnErreur,
} from './oversight-schemas';
import { communityActivity } from '../../services/community-activity-pair';
import { activeMembers, communityIsOpen, departedMembers, membersByActivity, servedCommunity, servedMember } from '../../services/community-activity-reads';

const COMMUNITY_ROLES = ['admin', 'moderator', 'member'] as const;
const STAFF_ROLES = ['admin', 'moderator'] as const;
const STAFF_LIMIT = 20;
const CONVERSATION_LIMIT = 20;

const FICHE_SELECT = {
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
  creator: { select: ADMIN_PERSON_SELECT },
} satisfies Prisma.CommunitySelect;

const MEMBER_SELECT = {
  id: true,
  role: true,
  joinedAt: true,
  leftAt: true,
  user: { select: ADMIN_PERSON_SELECT },
} satisfies Prisma.CommunityMemberSelect;

const staffRank = (role: string): number => STAFF_ROLES.indexOf(role as (typeof STAFF_ROLES)[number]);

async function loadFiche(prisma: PrismaClient, id: string, options: { readonly withConversations: boolean }) {
  const row = await prisma.community.findUnique({ where: { id }, select: FICHE_SELECT });
  if (!row) return null;

  const [activeMemberCount, leftMemberCount, conversationCount, postCount, conversations, staff] = await Promise.all([
    prisma.communityMember.count({ where: { communityId: id, ...activeMembers } }),
    prisma.communityMember.count({ where: { communityId: id, ...departedMembers } }),
    prisma.conversation.count({ where: { communityId: id } }),
    // NOT_DELETED, jamais `deletedAt: null` : un post vivant n'a pas la colonne (leçon 318).
    prisma.post.count({ where: { communityId: id, deletedAt: NOT_DELETED } }),
    options.withConversations
      ? prisma.conversation.findMany({
          where: { communityId: id },
          select: {
            id: true,
            title: true,
            identifier: true,
            type: true,
            isActive: true,
            lastMessageAt: true,
            _count: { select: conversationActiveMemberCountSelect },
          },
          // #19835 — la supervision RESTE sur `lastMessageAt` (décision) : elle
          // mesure le TRAFIC de messages d'une communauté, là où le rang
          // (max(`lastMessageAt`, `lastActivityAt`), #9026) est la règle d'ORDRE
          // de la liste d'un utilisateur. Une réaction ne fait pas d'un salon
          // muet un salon actif pour qui le supervise.
          orderBy: [{ lastMessageAt: 'desc' }, { id: 'desc' }],
          take: CONVERSATION_LIMIT,
        })
      : Promise.resolve([]),
    prisma.communityMember.findMany({
      where: { communityId: id, ...activeMembers, role: { in: [...STAFF_ROLES] } },
      select: { role: true, joinedAt: true, user: { select: ADMIN_PERSON_SELECT } },
      orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }],
      take: STAFF_LIMIT,
    }),
  ]);

  return {
    ...servedCommunity(row),
    activeMemberCount,
    leftMemberCount,
    conversationCount,
    postCount,
    conversations: conversations.map(({ _count, ...conversation }) => ({
      ...conversation,
      memberCount: _count.participants,
    })),
    staff: [...staff].sort((left, right) => staffRank(left.role) - staffRank(right.role)),
  };
}

const ficheSchema = {
  type: 'object',
  properties: {
    id: chaine,
    identifier: chaine,
    name: chaine,
    description: chaineNulle,
    avatar: chaineNulle,
    banner: chaineNulle,
    isPrivate: booleen,
    isActive: booleen,
    deletedAt: dateNulle,
    createdAt: dateServie,
    updatedAt: dateServie,
    creator: personneSchema,
    activeMemberCount: nombre,
    leftMemberCount: nombre,
    conversationCount: nombre,
    postCount: nombre,
    conversations: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: chaine,
          title: chaineNulle,
          identifier: chaineNulle,
          type: chaineNulle,
          isActive: booleen,
          lastMessageAt: dateNulle,
          memberCount: nombre,
        },
      },
    },
    staff: {
      type: 'array',
      items: {
        type: 'object',
        properties: { user: personneSchema, role: chaine, joinedAt: dateServie },
      },
    },
  },
} as const;

const memberSchema = {
  type: 'object',
  properties: {
    id: chaine,
    role: chaine,
    joinedAt: dateServie,
    isActive: booleen,
    leftAt: dateNulle,
    user: personneSchema,
  },
} as const;

const communityParams = {
  type: 'object',
  required: ['communityId'],
  properties: { communityId: { type: 'string', pattern: OBJECT_ID_PATTERN } },
} as const;

type MembersQuery = {
  offset?: string;
  limit?: string;
  search?: string;
  role?: (typeof COMMUNITY_ROLES)[number];
  isActive?: 'true' | 'false';
};

export function registerCommunityOversightRoutes(fastify: FastifyInstance): void {
  const guards = [
    fastify.authenticate,
    requirePermission('canAccessAdmin'),
    requirePermission('canManageCommunities'),
  ];

  fastify.get(
    '/communities/:communityId',
    {
      onRequest: guards,
      schema: {
        description:
          "La fiche d'une communauté : identité, état, chiffres, créateur, équipe et conversations. canAccessAdmin + canManageCommunities. #8876.",
        tags: ['admin'],
        summary: 'Get one community (admin)',
        security: [{ bearerAuth: [] }],
        params: communityParams,
        response: { 200: enveloppe(ficheSchema), ...reponsesEnErreur },
      },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      try {
        const { communityId } = request.params as { communityId: string };
        const fiche = await loadFiche(fastify.prisma, communityId, {
          withConversations: adminViewer(request).hasAdminRank,
        });
        if (!fiche) return sendNotFound(reply, 'Communauté introuvable');
        return sendSuccess(reply, fiche);
      } catch (error) {
        logError(fastify.log, 'Get admin community error:', error);
        return sendInternalError(reply, 'Erreur lors de la lecture de la communauté');
      }
    }
  );

  fastify.get(
    '/communities/:communityId/members',
    {
      onRequest: guards,
      schema: {
        description:
          "Les membres d'une communauté, nommés, avec leur rôle, leur arrivée et leur éventuel départ. canAccessAdmin + canManageCommunities. #8876.",
        tags: ['admin'],
        summary: 'List community members (admin)',
        security: [{ bearerAuth: [] }],
        params: communityParams,
        querystring: {
          type: 'object',
          properties: {
            offset: { type: 'string' },
            limit: { type: 'string' },
            search: { type: 'string', maxLength: 100, description: "Nom d'utilisateur ou nom affiché" },
            role: { type: 'string', enum: [...COMMUNITY_ROLES] },
            isActive: { type: 'string', enum: ['true', 'false'] },
          },
        },
        response: { 200: enveloppePaginee(memberSchema), ...reponsesEnErreur },
      },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      try {
        const { communityId } = request.params as { communityId: string };
        const query = request.query as MembersQuery;
        const { offset, limit } = validatePagination(query.offset, query.limit);

        const community = await fastify.prisma.community.findUnique({
          where: { id: communityId },
          select: { id: true },
        });
        if (!community) return sendNotFound(reply, 'Communauté introuvable');

        const search = (query.search ?? '').trim();
        const where: Prisma.CommunityMemberWhereInput = {
          communityId,
          ...(query.role ? { role: query.role } : {}),
          ...(query.isActive ? membersByActivity(query.isActive === 'true') : {}),
          ...(search !== ''
            ? {
                user: {
                  OR: [
                    { username: { contains: search, mode: 'insensitive' as const } },
                    { displayName: { contains: search, mode: 'insensitive' as const } },
                  ],
                },
              }
            : {}),
        };

        const [rows, total] = await Promise.all([
          fastify.prisma.communityMember.findMany({
            where,
            select: MEMBER_SELECT,
            orderBy: [{ joinedAt: 'desc' }, { id: 'desc' }],
            skip: offset,
            take: limit,
          }),
          fastify.prisma.communityMember.count({ where }),
        ]);

        return sendPaginatedSuccess(reply, rows.map(servedMember), { total, limit, offset, hasMore: offset + rows.length < total });
      } catch (error) {
        logError(fastify.log, 'List admin community members error:', error);
        return sendInternalError(reply, 'Erreur lors de la lecture des membres');
      }
    }
  );

  fastify.patch(
    '/communities/:communityId',
    {
      onRequest: guards,
      // Motif obligatoire sauf pour le rang souverain (spec 2026-10-04 § 4).
      preHandler: [requireReasonUnlessSovereign({ source: 'body', min: 10 })],
      schema: {
        description:
          "Désactive / réactive une communauté, ou la rend privée / publique. Motif écrit (10 caractères minimum), tracé. Désactiver la retire des lectures publiques ; ses conversations restent. canAccessAdmin + canManageCommunities ; changer la confidentialité exige en plus le rang d'administration (403 sinon). #8876.",
        tags: ['admin'],
        summary: 'Update a community (admin)',
        security: [{ bearerAuth: [] }],
        params: communityParams,
        body: {
          type: 'object',
          properties: {
            isActive: { type: 'boolean' },
            isPrivate: { type: 'boolean' },
            reason: { type: 'string', maxLength: 500, description: 'Motif consigné dans le journal (10 caractères minimum s\'il est fourni ; facultatif pour le rang souverain)' },
          },
        },
        response: { 200: enveloppe(ficheSchema), ...reponsesEnErreur },
      },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      try {
        const { communityId } = request.params as { communityId: string };
        const { isActive, isPrivate, reason } = request.body as {
          isActive?: boolean;
          isPrivate?: boolean;
          reason?: string;
        };
        if (isActive === undefined && isPrivate === undefined) {
          return sendBadRequest(reply, 'Aucun changement demandé : isActive ou isPrivate est requis');
        }

        const viewer = adminViewer(request);
        const withConversations = viewer.hasAdminRank;
        const current = await loadFiche(fastify.prisma, communityId, { withConversations });
        if (!current) return sendNotFound(reply, 'Communauté introuvable');

        const wasOpen = communityIsOpen(current);
        const activeChanged = isActive !== undefined && isActive !== wasOpen;
        const privacyChanged = isPrivate !== undefined && isPrivate !== current.isPrivate;
        if (!activeChanged && !privacyChanged) return sendSuccess(reply, current);
        if (privacyChanged && !viewer.hasAdminRank) {
          return sendForbidden(reply, "Rendre une communauté privée ou publique exige le rang d'administration");
        }

        // #16723 — même loi que la bascule du créateur : les occupants des
        // salons entrent sous son autorité avant, les autres sortent après.
        // #20694 — sans le budget des ajouts : la bascule de l'équipe exige le
        // rang d'administration, un motif et un journal d'audit (décision écrite).
        // #16739 — désactiver une communauté PUBLIQUE referme aussi ses salons
        // (une désactivée les garde comme une privée) : même loi, en silence —
        // on n'annonce pas d'ajout à une communauté qui s'éteint. Faire entrer
        // et sortir des personnes hors budget reste réservé au rang
        // d'administration (la dispense de #20694) : un MODERATOR désactive
        // (geste de modération, spec 2026-10-04 § 4) sans toucher aux salons.
        const closesSalons = viewer.hasAdminRank && isBecomingGuarded({ isPrivate: current.isPrivate, isActive: wasOpen }, { isPrivate, isActive });
        const deactivates = activeChanged && isActive === false;

        // #19590 — qui perd la communauté se lit AVANT : désactivée, elle n'a plus
        // d'audience ; et avant l'adoption, qui ne doit pas apprendre la fin d'une
        // communauté dont on ne lui a jamais dit qu'il était membre.
        // #23643 — même traitement que la suppression : une lecture en échec se
        // DIT, et on sert alors le créateur seul. Ici la perte serait
        // techniquement rattrapable (la désactivation garde les lignes
        // `communityMember`, seule la date de fermeture de la communauté les
        // rend invisibles à ce lecteur), mais le repli ne coûte rien et évite
        // une seconde règle pour la même question.
        const lostBy = deactivates
          ? servedCommunityDeletedAudience(
              await readCommunityDeletedAudience(fastify.prisma, communityId),
              current.creator.id,
            )
          : [];

        const adoption = { communityId, createdBy: current.creator.id, ...(deactivates ? { quiet: true as const } : {}) };
        const outsiders = closesSalons
          ? await admitSalonOccupants(fastify.prisma, adoption, communityMemberAnnouncerFrom(fastify))
          : [];

        await fastify.prisma.community.update({
          where: { id: communityId },
          data: {
            ...(activeChanged ? communityActivity({ isActive, at: new Date() }) : {}),
            ...(privacyChanged ? { isPrivate } : {}),
          },
        });
        if (closesSalons) {
          await closeSalonsAfterSwitch(
            { prisma: fastify.prisma, socketIOHandler: fastify.socketIOHandler, announce: communityMemberAnnouncerFrom(fastify) },
            { ...adoption, outsiders, now: new Date() },
          );
        }
        // #18435 — une désactivée n'annonce rien (le diffuseur ne lit que les actives).
        scheduleCommunityUpdatedBroadcastFrom(fastify, { communityId });
        if (deactivates) {
          scheduleCommunityDeletedBroadcastFrom(fastify, { communityId, reason: 'deactivated', audience: lostBy });
        }

        await withAudit(request, {
          action: 'ADMIN_COMMUNITY_UPDATED',
          entity: 'Community',
          entityId: communityId,
          userId: current.creator.id,
          reason,
          changes: {
            ...(activeChanged ? { isActive: { before: wasOpen, after: isActive } } : {}),
            ...(privacyChanged ? { isPrivate: { before: current.isPrivate, after: isPrivate } } : {}),
          },
        });

        const updated = await loadFiche(fastify.prisma, communityId, { withConversations });
        return sendSuccess(reply, updated ?? current);
      } catch (error) {
        logError(fastify.log, 'Update admin community error:', error);
        return sendInternalError(reply, 'Erreur lors de la mise à jour de la communauté');
      }
    }
  );
}

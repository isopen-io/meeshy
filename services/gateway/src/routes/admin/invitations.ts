import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { Prisma } from '@meeshy/shared/prisma/client';
import { logError } from '../../utils/logger';
import { validatePagination, buildPaginationMeta } from '../../utils/pagination';
import { validateQuery, validateBody, validateParams } from '../../validation/helpers.js';
import { InvitationsListQuerySchema, InvitationIdParamSchema, UpdateInvitationBodySchema } from '../../validation/admin-schemas.js';
import { sendSuccess, sendNotFound, sendBadRequest, sendConflict, sendInternalError } from '../../utils/response.js';
import { requirePermission, withAudit } from '../../middleware/authorize';
import { isRecordNotFound } from '../directory/friend-request-answer';

// Middleware pour vérifier les permissions admin
// `requireAdmin` était une garde LOCALE : elle rejouait une liste de rôles en dur
// (#4153). Elle nomme désormais la permission qu'elle exige, et la matrice
// décide — un seul endroit où lire la loi, un seul où la changer.
const requireAdmin = requirePermission('canCreateUsers');

const sendNotPending = (reply: FastifyReply) =>
  sendConflict(reply, 'Seule une demande en attente peut être rejetée', { code: 'INVITATION_NOT_PENDING' });

/**
 * Timeline quotidienne des invitations, agrégée côté MongoDB (#4465).
 *
 * `GET /admin/invitations/timeline/daily` faisait un `findMany` sur les 7
 * derniers jours (`select: { createdAt, status }`, sans `take`) pour replier
 * chaque ligne en JS dans un compte par jour × statut. Un seul `$group` par
 * {jour, statut} fait le même repliement en base — patron de
 * `dailyLanguageCountsPipeline` (`admin/languages.ts`) : une SEULE
 * agrégation, donc pas de `$facet` (qui combine plusieurs agrégations sur le
 * même `$match`, patron de `admin/messages.ts`).
 *
 * Borné à 7 jours × (nombre de statuts distincts, ~4 en pratique —
 * pending/accepted/rejected/blocked) lignes rendues, jamais une par
 * invitation.
 */
type TimelineJourStatutRow = {
  readonly _id: { readonly date: string; readonly status: string };
  readonly count: number;
};

function invitationsTimelinePipeline(since: Date): Prisma.InputJsonValue[] {
  return [
    { $match: { createdAt: { $gte: { $date: since.toISOString() } } } },
    {
      $group: {
        _id: {
          date: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: 'UTC' } },
          status: '$status',
        },
        count: { $sum: 1 },
      },
    },
  ] as unknown as Prisma.InputJsonValue[];
}

export async function invitationRoutes(fastify: FastifyInstance) {
  /**
   * GET /api/admin/invitations
   * Liste des invitations avec pagination et filtres
   */
  fastify.get('/', {
    onRequest: [fastify.authenticate, requireAdmin],
    preHandler: [validateQuery(InvitationsListQuerySchema)]
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const query = request.query as any;
      const pagination = validatePagination(query.offset, query.limit);

      // Construire les filtres
      const where: any = {};

      if (query.status) {
        where.status = query.status;
      }

      // `communityId` reste ACCEPTÉ (rétrocompatible) mais n'est pas posé :
      // `FriendRequest` n'a pas cette colonne, et Prisma refusait la requête.

      if (query.senderId) {
        where.senderId = query.senderId;
      }

      // Les invitations peuvent être de plusieurs types:
      // 1. FriendRequest (demandes d'ami)
      // 2. CommunityMember avec status pending (invitations communauté)

      // Pour l'instant, utilisons FriendRequest comme base
      const [friendRequests, totalFriendRequests] = await Promise.all([
        fastify.prisma.friendRequest.findMany({
          where,
          include: {
            sender: {
              select: {
                id: true,
                username: true,
                displayName: true,
                avatar: true
              }
            },
            receiver: {
              select: {
                id: true,
                username: true,
                displayName: true,
                avatar: true
              }
            }
          },
          orderBy: { createdAt: 'desc' },
          skip: pagination.offset,
          take: pagination.limit
        }),
        fastify.prisma.friendRequest.count({ where })
      ]);

      // Transformer en format d'invitation générique
      const invitations = friendRequests.map(fr => ({
        id: fr.id,
        senderId: fr.senderId,
        receiverId: fr.receiverId,
        type: 'friend' as const,
        status: fr.status,
        message: fr.message || undefined,
        createdAt: fr.createdAt,
        updatedAt: fr.updatedAt,
        sender: fr.sender,
        receiver: fr.receiver
      }));

      const paginationMeta = buildPaginationMeta(
        totalFriendRequests,
        pagination.offset,
        pagination.limit,
        friendRequests.length
      );

      return sendSuccess(reply, { invitations, pagination: paginationMeta });
    } catch (error) {
      logError(fastify.log, 'Get invitations error:', error);
      return sendInternalError(reply, 'Erreur lors de la récupération des invitations');
    }
  });

  /**
   * GET /api/admin/invitations/stats
   * Statistiques des invitations
   */
  fastify.get('/stats', {
    onRequest: [fastify.authenticate, requireAdmin]
  }, async (_request: FastifyRequest, reply: FastifyReply) => {
    try {
      const [
        totalInvitations,
        pendingInvitations,
        acceptedInvitations,
        rejectedInvitations,
        invitationsByType
      ] = await Promise.all([
        fastify.prisma.friendRequest.count(),
        fastify.prisma.friendRequest.count({ where: { status: 'pending' } }),
        fastify.prisma.friendRequest.count({ where: { status: 'accepted' } }),
        fastify.prisma.friendRequest.count({ where: { status: 'rejected' } }),
        fastify.prisma.friendRequest.groupBy({
          by: ['status'],
          _count: {
            id: true
          }
        })
      ]);

      // Statistiques récentes (7 derniers jours)
      const sevenDaysAgo = new Date();
      sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

      const recentInvitations = await fastify.prisma.friendRequest.count({
        where: { createdAt: { gte: sevenDaysAgo } }
      });

      // Taux d'acceptation
      const acceptanceRate = totalInvitations > 0
        ? Math.round((acceptedInvitations / totalInvitations) * 100)
        : 0;

      return sendSuccess(reply, {
          total: totalInvitations,
          pending: pendingInvitations,
          accepted: acceptedInvitations,
          rejected: rejectedInvitations,
          recentInvitations,
          acceptanceRate,
          byType: invitationsByType.reduce((acc, item) => {
            acc[item.status] = item._count.id;
            return acc;
          }, {} as Record<string, number>)
        });
    } catch (error) {
      logError(fastify.log, 'Get invitation stats error:', error);
      return sendInternalError(reply, 'Erreur lors de la récupération des statistiques');
    }
  });

  /**
   * GET /api/admin/invitations/:id
   * Détails d'une invitation
   */
  fastify.get('/:id', {
    onRequest: [fastify.authenticate, requireAdmin],
    preHandler: [validateParams(InvitationIdParamSchema)]
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const { id } = request.params as { id: string };

      const invitation = await fastify.prisma.friendRequest.findUnique({
        where: { id },
        include: {
          sender: {
            select: {
              id: true,
              username: true,
              displayName: true,
              firstName: true,
              lastName: true,
              avatar: true,
              email: true
            }
          },
          receiver: {
            select: {
              id: true,
              username: true,
              displayName: true,
              firstName: true,
              lastName: true,
              avatar: true,
              email: true
            }
          }
        }
      });

      if (!invitation) {
        return sendNotFound(reply, 'Invitation non trouvée');
      }

      return sendSuccess(reply, {
          id: invitation.id,
          senderId: invitation.senderId,
          receiverId: invitation.receiverId,
          type: 'friend',
          status: invitation.status,
          message: invitation.message || undefined,
          createdAt: invitation.createdAt,
          updatedAt: invitation.updatedAt,
          sender: invitation.sender,
          receiver: invitation.receiver
        });
    } catch (error) {
      logError(fastify.log, 'Get invitation details error:', error);
      return sendInternalError(reply, 'Erreur lors de la récupération de l\'invitation');
    }
  });

  /**
   * PATCH /api/admin/invitations/:id
   * Rejeter une demande de contact EN ATTENTE (le seul geste d'administration).
   *
   * `accepted` est refusé en 400 : ce statut EST l'amitié, et la console ne peut pas en
   * créer une que ni l'un ni l'autre membre n'a consentie. Une demande déjà tranchée
   * (acceptée ou rejetée) répond 409 — pas de réouverture, pas de second rejet.
   */
  fastify.patch('/:id', {
    onRequest: [fastify.authenticate, requireAdmin],
    preHandler: [validateParams(InvitationIdParamSchema), validateBody(UpdateInvitationBodySchema)]
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const { id } = request.params as { id: string };
      const { status } = request.body as { status: string };

      /* istanbul ignore next -- Zod z.enum enforces valid status; guard unreachable */
      if (status !== 'rejected') {
        return sendBadRequest(reply, 'Statut invalide');
      }

      // L'état d'AVANT est ce qui fait le « avant » du journal — et un identifiant
      // inconnu est un 404 net plutôt qu'une erreur d'écriture opaque.
      const before = await fastify.prisma.friendRequest.findUnique({
        where: { id },
        select: { id: true, status: true, senderId: true, receiverId: true }
      });
      if (!before) {
        return sendNotFound(reply, 'Invitation non trouvée');
      }
      if (before.status !== 'pending') return sendNotPending(reply);

      // La condition voyage avec l'écriture : une demande acceptée entre-temps ne se rejette pas.
      const parties = { select: { id: true, username: true, displayName: true } };
      const invitation = await fastify.prisma.friendRequest
        .update({
          where: { id, status: 'pending' },
          data: { status, respondedAt: new Date() },
          include: { sender: parties, receiver: parties },
        })
        .catch((error: unknown) => {
          if (isRecordNotFound(error)) return null;
          throw error;
        });
      if (!invitation) return sendNotPending(reply);

      await withAudit(request, {
        action: 'ADMIN_INVITATION_STATUS_SET',
        entity: 'FriendRequest',
        entityId: id,
        userId: before.receiverId,
        changes: { status: { before: before.status, after: invitation.status } },
      });

      return sendSuccess(reply, invitation, { message: 'Invitation rejetée' });
    } catch (error) {
      logError(fastify.log, 'Update invitation error:', error);
      return sendInternalError(reply, 'Erreur lors de la mise à jour de l\'invitation');
    }
  });

  /**
   * GET /api/admin/invitations/timeline/daily
   * Évolution quotidienne des invitations sur 7 jours
   */
  fastify.get('/timeline/daily', {
    onRequest: [fastify.authenticate, requireAdmin]
  }, async (_request: FastifyRequest, reply: FastifyReply) => {
    try {
      const sevenDaysAgo = new Date();
      sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
      sevenDaysAgo.setHours(0, 0, 0, 0);

      // Comptage par jour × statut — agrégé côté MongoDB (#4465, patron de
      // `dailyLanguageCountsPipeline` dans `admin/languages.ts`).
      const rows = await fastify.prisma.friendRequest.aggregateRaw({
        pipeline: invitationsTimelinePipeline(sevenDaysAgo)
      }) as unknown as ReadonlyArray<TimelineJourStatutRow>;

      // Grouper par jour
      const dailyData: Record<string, { sent: number; accepted: number; rejected: number }> = {};

      for (let i = 6; i >= 0; i--) {
        const date = new Date();
        date.setDate(date.getDate() - i);
        const dateKey = date.toISOString().split('T')[0];
        dailyData[dateKey] = { sent: 0, accepted: 0, rejected: 0 };
      }

      rows.forEach(row => {
        const bucket = dailyData[row._id.date];
        if (!bucket) return;
        bucket.sent += row.count;
        if (row._id.status === 'accepted') bucket.accepted += row.count;
        if (row._id.status === 'rejected') bucket.rejected += row.count;
      });

      const timeline = Object.entries(dailyData).map(([date, data]) => ({
        date,
        sent: data.sent,
        accepted: data.accepted,
        rejected: data.rejected
      }));

      return sendSuccess(reply, timeline);
    } catch (error) {
      logError(fastify.log, 'Get invitations timeline error:', error);
      return sendInternalError(reply, 'Erreur lors de la récupération de la timeline');
    }
  });
}

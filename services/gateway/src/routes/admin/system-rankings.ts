import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { logError } from '../../utils/logger';
import { type RankingQuery } from './types';
import { UnifiedAuthRequest } from '../../middleware/auth';
import { validateQuery } from '../../validation/helpers.js';
import { RankingsQuerySchema } from '../../validation/admin-schemas.js';
import { sendSuccess, sendBadRequest, sendInternalError } from '../../utils/response.js';
import { permissionsService } from '../../services/admin/permissions.service';
import type { UserRoleEnum } from '@meeshy/shared/types';
import { requirePermission } from '../../middleware/authorize';
import { trackingUrlHost } from './tracking-link-url';
import { adminViewer } from './oversight-viewer';
import { buildUserRankings, fetchUserDetails } from './ranking-people';
import { CONVERSATION_RANKINGS, MESSAGE_RANKINGS, PEOPLE_RANKINGS, readRanking, type RankedCount } from './ranking-pipelines';
import {
  loadConversationNamePreviews,
  servedNamePreview,
  type ConversationNamePreview,
} from './conversation-name-preview';
import { listRankFromColumns } from '@meeshy/shared/utils/conversation-list-rank';
import { RANK_SELECT, highestRankedConversations } from '../../services/conversations/highestRanked';
import { discoverConversationIdsByMessageIds, withOrphanedSenderRepair } from '../../services/messaging/withOrphanedSenderRepair';

// `requireAdmin` était une garde LOCALE : elle rejouait une liste de rôles en dur
// (#4153). Elle nomme désormais la permission qu'elle exige, et la matrice
// décide — un seul endroit où lire la loi, un seul où la changer.
//
// #4157 — LE PLUS GRAVE des écarts de la matrice : `/admin/ranking` sert un
// palmarès NOMINATIF (username, displayName, avatar, jusqu'à 100 comptes) de
// qui écrit le plus, qui a le plus de contacts, qui appelle le plus — ce
// n'est pas une statistique agrégée comme le reste de `/admin/analytics/*`,
// c'est une liste d'UTILISATEURS. `canViewAnalytics` admettait ANALYST, qui
// n'a le droit de lister PERSONNE (`canViewUsers = false` dans la matrice
// centrale) : un rôle sans accès administrateur consultait un classement
// nominatif de la plateforme entière. La garde juste est celle qui gouverne
// déjà `GET /admin/anonymous-users` pour la même raison — `canViewUsers` —
// et non `canViewAnalytics`, qui parle d'agrégats, pas d'identités. Sous la
// matrice actuelle les deux permissions coïncident exactement sur
// BIGBOSS/ADMIN/MODERATOR/AUDIT (les quatre rôles qui ont `canAccessAdmin`) ;
// seul ANALYST diverge, et c'est précisément lui qu'il faut exclure.
const requireAdmin = requirePermission('canViewUsers');

function getPeriodStartDate(period: string): Date | null {
  const now = new Date();
  switch (period) {
    case '1d':
      return new Date(now.getTime() - 1 * 24 * 60 * 60 * 1000);
    case '7d':
      return new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    case '30d':
      return new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    case '60d':
      return new Date(now.getTime() - 60 * 24 * 60 * 60 * 1000);
    case '90d':
      return new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
    case '180d':
      return new Date(now.getTime() - 180 * 24 * 60 * 60 * 1000);
    case '365d':
      return new Date(now.getTime() - 365 * 24 * 60 * 60 * 1000);
    case 'all':
    default:
      return null;
  }
}

// ═══════════════════════════════════════════════════════════════════
// HELPERS
// ═══════════════════════════════════════════════════════════════════

type ConvoInfo = { id: string; identifier: string; title: string | null; type: string; avatar: string | null };

// #8876 (R1) — une conversation SANS titre se nomme par ses membres. `canSeeMembers` (le rang
// d'administration) gouverne l'aperçu : qui parle à qui est l'inventaire des conversations. Sans
// ce rang la carte est vide et les lignes ne portent ni `participants` ni `total`.
type ConvoDetails = ConvoInfo & { preview?: ConversationNamePreview };

async function fetchConvoDetails(
  fastify: FastifyInstance,
  convoIds: string[],
  canSeeMembers: boolean
): Promise<Map<string, ConvoDetails>> {
  if (convoIds.length === 0) return new Map();
  const convos = await fastify.prisma.conversation.findMany({
    where: { id: { in: convoIds } },
    select: { id: true, identifier: true, title: true, type: true, avatar: true }
  });
  const previews = await loadConversationNamePreviews(fastify.prisma, convos, { allowed: canSeeMembers });
  return new Map(convos.map(c => [c.id, { ...c, preview: previews.get(c.id) }]));
}

function buildConvoRankings(sorted: readonly RankedCount[], convoMap: Map<string, ConvoDetails>) {
  return sorted.map(([convoId, count]) => {
    const convo = convoMap.get(convoId);
    return {
      id: convoId,
      identifier: convo?.identifier,
      title: convo?.title || convo?.identifier || 'Sans titre',
      type: convo?.type,
      image: convo?.avatar,
      ...servedNamePreview(convo?.preview),
      count
    };
  });
}

function dateWhere(startDate: Date | null, field = 'createdAt') {
  return startDate ? { [field]: { gte: startDate } } : {};
}

// ═══════════════════════════════════════════════════════════════════
// RANK USERS
// ═══════════════════════════════════════════════════════════════════

async function rankUsers(fastify: FastifyInstance, criterion: string, startDate: Date | null, limit: number, canSeePresence: boolean) {
  const ranking = PEOPLE_RANKINGS[criterion];
  if (!ranking) return [];
  const top = await readRanking(fastify.prisma, ranking, startDate, limit);
  return buildUserRankings(top, await fetchUserDetails(fastify, top.map(([id]) => id)), canSeePresence);
}

// ═══════════════════════════════════════════════════════════════════
// RANK CONVERSATIONS
// ═══════════════════════════════════════════════════════════════════

async function rankConversations(
  fastify: FastifyInstance,
  criterion: string,
  startDate: Date | null,
  limit: number,
  canSeeMembers: boolean
) {
  const ranking = CONVERSATION_RANKINGS[criterion];
  if (ranking) {
    const top = await readRanking(fastify.prisma, ranking, startDate, limit);
    return buildConvoRankings(top, await fetchConvoDetails(fastify, top.map(([id]) => id), canSeeMembers));
  }

  switch (criterion) {
    case 'recent_activity': {
      // #19835 — ce classement PASSE au RANG (max(`lastMessageAt`,
      // `lastActivityAt`), #9026), là où ses trois voisins d'administration
      // restent sur le dernier message. La raison n'est pas une préférence : la
      // surface PROMET l'activité à l'administrateur, en QUATRE langues
      // (« Activité la plus récente », `apps/web/src/lib/interface-catalogs/
      // admin/classement-supervision-*.ts`), et le champ servi s'appelle
      // `lastActivity`. Une réaction, un appel, une épingle sont de l'activité.
      //
      // Le filtre de fenêtre suit, et il s'écrit : max(a, b) ≥ X ⟺ a ≥ X OU
      // b ≥ X — le même idiome que `list-rank.ts`. Seul l'ORDRE ne s'écrit pas
      // en Prisma, et c'est ce que les deux flux résolvent ; ce classement n'a
      // ni curseur ni `skip`, donc `take: limit` suffit à la preuve du top-K.
      const convos = await highestRankedConversations(
        (stream) => fastify.prisma.conversation.findMany({
          where: startDate
            ? { ...stream.where, OR: [{ lastMessageAt: { gte: startDate } }, { lastActivityAt: { gte: startDate } }] }
            : { ...stream.where },
          select: { ...RANK_SELECT, identifier: true, title: true, type: true, avatar: true },
          orderBy: stream.orderBy,
          take: limit
        }),
        limit
      );
      const previews = await loadConversationNamePreviews(fastify.prisma, convos, { allowed: canSeeMembers });
      return convos.map(c => ({
        id: c.id,
        identifier: c.identifier,
        title: c.title || c.identifier || 'Sans titre',
        type: c.type,
        image: c.avatar,
        ...servedNamePreview(previews.get(c.id)),
        count: 0,
        // Le champ dit « activité » : il sert donc le RANG, pas le dernier message.
        lastActivity: listRankFromColumns(c)?.toISOString()
      }));
    }

    default:
      return [];
  }
}

// ═══════════════════════════════════════════════════════════════════
// RANK MESSAGES
// ═══════════════════════════════════════════════════════════════════

async function rankMessages(
  fastify: FastifyInstance,
  criterion: string,
  startDate: Date | null,
  limit: number,
  canSeeMembers: boolean
) {
  async function fetchAndBuildMessageRankings(entries: readonly RankedCount[]) {
    const messageIds = entries.map(([messageId]) => messageId);
    // Un classement platefome-entière ne connaît aucune conversation d'avance
    // (#6516) : la portée se DÉCOUVRE depuis les mêmes ids, jamais `sender`.
    const messages = await withOrphanedSenderRepair(
      { prisma: fastify.prisma, conversationIds: discoverConversationIdsByMessageIds(fastify.prisma, messageIds) },
      () =>
        fastify.prisma.message.findMany({
          where: { id: { in: messageIds } },
          // #8876 — JAMAIS `content` : un classement de messages nomme un message par
          // son auteur, sa conversation, sa date et son type ; il ne le LIT pas.
          // Même classe que #6919 (`GET /admin/messages`) : le texte d'un message ne se
          // lit que par la lecture souveraine d'une conversation, avec un motif écrit.
          // Ce n'est pas un masquage : la colonne n'est même pas demandée à la base.
          select: {
            id: true,
            messageType: true,
            createdAt: true,
            sender: {
              select: { id: true, userId: true, displayName: true, avatar: true, user: { select: { username: true } } }
            },
            conversation: {
              select: { id: true, identifier: true, title: true, type: true }
            }
          }
        })
    );
    const msgMap = new Map(messages.map(m => [m.id, m]));
    const previews = await loadConversationNamePreviews(
      fastify.prisma,
      messages.flatMap(m => (m.conversation ? [m.conversation] : [])),
      { allowed: canSeeMembers }
    );
    return entries.map(([messageId, count]) => {
      const msg = msgMap.get(messageId);
      return {
        id: messageId,
        messageType: msg?.messageType,
        createdAt: msg?.createdAt?.toISOString(),
        sender: msg?.sender ? { ...msg.sender, username: msg.sender.user?.username } : undefined,
        conversation: msg?.conversation
          ? { ...msg.conversation, ...servedNamePreview(previews.get(msg.conversation.id)) }
          : msg?.conversation,
        count
      };
    });
  }

  const ranking = MESSAGE_RANKINGS[criterion];
  return ranking ? fetchAndBuildMessageRankings(await readRanking(fastify.prisma, ranking, startDate, limit)) : [];
}

// ═══════════════════════════════════════════════════════════════════
// RANK LINKS
// ═══════════════════════════════════════════════════════════════════

// #8876 — `originalUrl` est lue pour en tirer l'ORIGINE et rien d'autre : une invitation collée
// dans un message devient `…/chat/<linkId>`, une clé de jointure. Le web ne lit que l'hôte.
async function rankLinks(fastify: FastifyInstance, criterion: string, startDate: Date | null, limit: number) {
  switch (criterion) {
    case 'tracking_links_most_visited':
    case 'clicks': {
      const links = await fastify.prisma.trackingLink.findMany({
        where: { ...dateWhere(startDate), totalClicks: { gt: 0 } },
        select: {
          id: true,
          token: true,
          originalUrl: true,
          totalClicks: true,
          uniqueClicks: true,
          createdAt: true,
          creator: {
            select: { id: true, username: true, displayName: true, avatar: true }
          }
        },
        orderBy: { totalClicks: 'desc' },
        take: limit
      });
      return links.map(l => ({
        id: l.id,
        token: l.token,
        originalUrl: trackingUrlHost(l.originalUrl),
        totalClicks: l.totalClicks,
        uniqueClicks: l.uniqueClicks,
        createdAt: l.createdAt?.toISOString(),
        creator: l.creator,
        count: l.totalClicks
      }));
    }

    case 'tracking_links_most_unique': {
      const links = await fastify.prisma.trackingLink.findMany({
        where: { ...dateWhere(startDate), uniqueClicks: { gt: 0 } },
        select: {
          id: true,
          token: true,
          originalUrl: true,
          totalClicks: true,
          uniqueClicks: true,
          createdAt: true,
          creator: {
            select: { id: true, username: true, displayName: true, avatar: true }
          }
        },
        orderBy: { uniqueClicks: 'desc' },
        take: limit
      });
      return links.map(l => ({
        id: l.id,
        token: l.token,
        originalUrl: trackingUrlHost(l.originalUrl),
        totalClicks: l.totalClicks,
        uniqueClicks: l.uniqueClicks,
        createdAt: l.createdAt?.toISOString(),
        creator: l.creator,
        count: l.uniqueClicks
      }));
    }

    case 'share_links_most_used':
    case 'uses': {
      // #8876 — ni `linkId` ni `identifier` ne sont lus : ils OUVRENT la conversation
      // (`SHARE_LINK_JOIN_KEY_COLUMNS`), et un classement d'administration n'a pas à
      // les distribuer. Un lien sans nom est servi `name: null`, jamais sous son secret.
      const topShareLinks = await fastify.prisma.conversationShareLink.findMany({
        where: { isActive: true },
        select: {
          id: true,
          name: true,
          currentUses: true,
          maxUses: true,
          createdAt: true,
          creator: {
            select: { id: true, username: true, displayName: true, avatar: true }
          },
          conversation: {
            select: { id: true, identifier: true, title: true, type: true }
          }
        },
        orderBy: { currentUses: 'desc' },
        take: limit
      });
      return topShareLinks.map(l => ({
        id: l.id,
        name: l.name?.trim() || null,
        currentUses: l.currentUses,
        maxUses: l.maxUses,
        createdAt: l.createdAt?.toISOString(),
        creator: l.creator,
        conversation: l.conversation,
        count: l.currentUses
      }));
    }

    case 'share_links_most_unique_sessions': {
      const topShareLinks = await fastify.prisma.conversationShareLink.findMany({
        where: { isActive: true, currentUniqueSessions: { gt: 0 } },
        select: {
          id: true,
          name: true,
          currentUses: true,
          currentUniqueSessions: true,
          maxUses: true,
          createdAt: true,
          creator: {
            select: { id: true, username: true, displayName: true, avatar: true }
          },
          conversation: {
            select: { id: true, identifier: true, title: true, type: true }
          }
        },
        orderBy: { currentUniqueSessions: 'desc' },
        take: limit
      });
      return topShareLinks.map(l => ({
        id: l.id,
        name: l.name?.trim() || null,
        currentUses: l.currentUses,
        currentUniqueSessions: l.currentUniqueSessions,
        maxUses: l.maxUses,
        createdAt: l.createdAt?.toISOString(),
        creator: l.creator,
        conversation: l.conversation,
        count: l.currentUniqueSessions
      }));
    }

    default:
      return [];
  }
}

// ═══════════════════════════════════════════════════════════════════
// ROUTE
// ═══════════════════════════════════════════════════════════════════

export async function systemRankingsRoutes(fastify: FastifyInstance) {
  fastify.get('/ranking', {
    onRequest: [fastify.authenticate, requireAdmin],
    preHandler: [validateQuery(RankingsQuerySchema)]
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      // Directive produit 2026-08-25 : `requireAdmin` laisse passer AUDIT/ANALYST,
      // qui n'ont plus le droit de voir `lastActivity` sur un classement.
      const viewerRole = (request as UnifiedAuthRequest).authContext!.registeredUser!.role as UserRoleEnum;
      const canSeePresence = permissionsService.canViewPresence(viewerRole);
      const canSeeMembers = adminViewer(request).hasAdminRank;

      const { entityType = 'users', criterion = 'messages_sent', period = '30d', limit = '50' } = request.query as RankingQuery;
      const limitNum = Math.min(Math.max(1, parseInt(limit || '50', 10) || 50), 100);
      const startDate = getPeriodStartDate(period || '30d');

      let rankings: any[] = [];

      switch (entityType) {
        case 'users':
          rankings = await rankUsers(fastify, criterion || 'messages_sent', startDate, limitNum, canSeePresence);
          break;
        case 'conversations':
          rankings = await rankConversations(fastify, criterion || 'message_count', startDate, limitNum, canSeeMembers);
          break;
        case 'messages':
          rankings = await rankMessages(fastify, criterion || 'most_reactions', startDate, limitNum, canSeeMembers);
          break;
        case 'links':
          rankings = await rankLinks(fastify, criterion || 'tracking_links_most_visited', startDate, limitNum);
          break;
        default:
          return sendBadRequest(reply, `Type d'entite inconnu: ${entityType}`);
      }

      return sendSuccess(reply, { rankings, entityType, criterion, period, total: rankings.length });
    } catch (error) {
      logError(fastify.log, 'Get admin rankings error:', error);
      return sendInternalError(reply, 'Erreur lors de la recuperation des classements');
    }
  });
}

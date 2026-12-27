import { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { MESSAGE_ATTACHMENT_ORDER } from '../../services/attachments/attachmentIncludes';
import {
  generateDefaultConversationTitle,
  resolveUserLanguagesOrdered
} from '@meeshy/shared/utils/conversation-helpers';
import { resolveParticipantAvatar, resolveParticipantDisplayName } from '@meeshy/shared/utils/participant-helpers';
import { canViewExactMemberCount, presentMemberCount } from '@meeshy/shared/utils/member-visibility';
import { MessageReadStatusService } from '../../services/MessageReadStatusService.js';
import { resolveVisibleLastMessages } from '../../services/resolveVisibleLastMessage';
import { UnifiedAuthRequest } from '../../middleware/auth';
import {
  conversationMinimalSchema,
  errorResponseSchema
} from '@meeshy/shared/types/api-schemas';
import type { SearchQuery } from './types';
import { PARTICIPATION_VIVANTE } from './utils/access-control';
import { sendSuccess, sendInternalError } from '../../utils/response';
import { getPresenceVisibilityService } from '../../services/PresenceVisibilityService';
import { presenceFor, viewerFromRequest } from '../users/presence-gate';
import { enhancedLogger } from '../../utils/logger-enhanced.js';
import { sharedPlaceFromMetadata } from '../../services/location/sharedPlace';
import { HISTORY_FLOOR_PARTICIPANT_SELECT, loadHistoryFloorsOrFail } from '../../services/historyFloor';
import {
  buildLastMessagePreviewTranslations,
  truncateMessagePreview
} from './utils/last-message-preview';
import { isPreviewWithheld, resolvePreviewProtection } from './utils/last-message-nature';
import { servedListPreviewAttachment } from './utils/list-last-message-body';
import { withoutCaptureNotices } from '../../services/messaging/captureNoticeVisibility';
import { loadRowRelations } from './utils/list-rows';
import { externalVisibilityClauses, resolveSearchParts } from './utils/list-viewer-scope';
import { announcesCapability, appendVary, CLIENT_CAPABILITIES, CLIENT_CAPABILITIES_HEADER } from '../../utils/client-capabilities';
import { loadOwnClocks, readPageWithOwnClocks, withOwnClock } from '../../services/conversations/ownClock';

const logger = enhancedLogger.child({ module: 'ConversationSearchRoutes' });

/**
 * Enregistre les routes de recherche de conversations
 */
/**
 * L'aperçu du dernier message rendu par la recherche de conversations. Extrait
 * pour la même raison que son jumeau de `core.ts` : la reprise qui cherche le
 * dernier message ENCORE VISIBLE (`clear-history` / `delete-for-me`) doit
 * rendre exactement la même forme que la sélection imbriquée.
 */
const conversationSearchPreviewInclude = {
  sender: {
    select: {
      id: true,
      userId: true,
      displayName: true,
      avatar: true,
      user: {
        select: {
          id: true,
          username: true,
          displayName: true,
          avatar: true,
          isOnline: true,
        },
      },
    },
  },
  attachments: { orderBy: MESSAGE_ATTACHMENT_ORDER, take: 1 },
  _count: { select: { attachments: true } },
} as const;

/** Un membre de la ligne trouvée : de quoi la titrer et, pour un membre, la nommer. */
const conversationSearchMemberSelect = {
  id: true,
  userId: true,
  displayName: true,
  user: {
    select: {
      id: true,
      username: true,
      displayName: true,
      // #8970 — `generateDefaultConversationTitle` nomme un membre
      // `displayName` → `firstName lastName` → `username`. Ne pas
      // charger le nom réel ici ne dégradait pas le titre : il le
      // rendait IMPOSSIBLE — la fonction ne recevait que deux des
      // quatre champs, et cette route était la seule des quatre
      // appelantes dans ce cas. Ses trois soeurs
      // (`conversationCard.ts`, `core-detail.ts`, `core-list.ts`)
      // les chargent depuis toujours.
      firstName: true,
      lastName: true,
    },
  },
} as const;

type Dated = { readonly id: string; readonly lastMessageAt: Date };

/** À date égale, l'ordre de création : sans départage, il dépendrait du plan que MongoDB choisit. */
const newestFirst = (a: Dated, b: Dated): number => b.lastMessageAt.getTime() - a.lastMessageAt.getTime() || (a.id < b.id ? -1 : 1);

/** Les plus récentes de ces lectures réunies, chacune une fois. */
const newestOf = (reads: readonly (readonly Dated[])[], take: number): Dated[] =>
  [...new Map(reads.flat().map((row) => [row.id, row])).values()].sort(newestFirst).slice(0, take);

export function registerSearchRoutes(
  fastify: FastifyInstance,
  prisma: PrismaClient,
  requiredAuth: any
) {
  // Route pour rechercher des conversations
  fastify.get<{ Querystring: SearchQuery }>('/conversations/search', {
    schema: {
      description: 'Search conversations by title or participant names',
      tags: ['conversations'],
      summary: 'Search conversations',
      querystring: {
        type: 'object',
        required: ['q'],
        properties: {
          q: { type: 'string', description: 'Search query string', minLength: 1 }
        }
      },
      response: {
        200: {
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: {
              type: 'array',
              items: conversationMinimalSchema
            }
          }
        },
        401: errorResponseSchema,
        500: errorResponseSchema
      }
    },
    preValidation: [requiredAuth]
  }, async (request, reply) => {
    try {
      const { q } = request.query;
      const authRequest = request as UnifiedAuthRequest;
      const userId = authRequest.authContext.userId;

      const servesExternal = announcesCapability(request.headers, CLIENT_CAPABILITIES.externalConversations);
      appendVary(reply, CLIENT_CAPABILITIES_HEADER);

      if (!q || q.trim().length === 0) {
        return sendSuccess(reply, []);
      }

      // Step 1: Find matching user IDs by name search
      const matchingUsers = await prisma.user.findMany({
        where: {
          isActive: true,
          OR: [
            { firstName: { contains: q, mode: 'insensitive' } },
            { lastName: { contains: q, mode: 'insensitive' } },
            { username: { contains: q, mode: 'insensitive' } },
            { displayName: { contains: q, mode: 'insensitive' } },
          ],
        },
        select: { id: true },
        take: 100,
      });
      const matchingUserIds = matchingUsers.map(u => u.id);

      // Step 2: Find conversations matching by participant userId OR by title, among those THIS viewer may find
      const clocks = await loadOwnClocks(prisma, userId);
      const parts = await resolveSearchParts(prisma, {
        userId,
        text: { title: { contains: q, mode: 'insensitive' } },
        matchingUserIds,
        ownIds: [...clocks.keys()],
      });
      const found = await readPageWithOwnClocks<Dated>({
        clocks,
        take: 50,
        // #17117 — un ancien client ne trouve pas de conversation externe (`utils/list-viewer-scope.ts`).
        where: { isActive: true, AND: externalVisibilityClauses(servesExternal) },
        // #19835 — cette surface RESTE sur `lastMessageAt`, et c'est une décision :
        // on cherche un MESSAGE, pas une activité. Trier les résultats d'une
        // recherche de texte sur le rang (max(`lastMessageAt`, `lastActivityAt`),
        // #9026) remonterait une conversation où l'on vient de réagir au-dessus de
        // celle où le mot cherché a été écrit le plus récemment. La question ne se
        // repose pas sans une décision produit qui dise l'inverse.
        read: async (where, { take }) => newestOf(await Promise.all(parts.map((part) => prisma.conversation.findMany({
          where: { AND: [part, where] },
          orderBy: [{ lastMessageAt: 'desc' }, { id: 'asc' }],
          take,
          select: { id: true, lastMessageAt: true },
        }))), take),
        compare: newestFirst,
      });
      const rows = found.length === 0 ? [] : await prisma.conversation.findMany({
        where: { isActive: true, id: { in: found.map((row) => row.id) } },
        take: found.length,
      });
      const rowById = new Map(rows.map((row) => [row.id, withOwnClock(row, clocks.get(row.id))]));
      const page = found.flatMap(({ id }) => rowById.get(id) ?? []);

      const conversationIds = page.map(c => c.id);

      // Appartenance de l'appelant, résolue UNE fois pour la page entière.
      // La clause `WHERE` ci-dessus laisse délibérément passer les salons
      // `public`/`global` dont l'appelant n'est PAS membre (la recherche
      // globale les veut) : ce drapeau est le seul signal qui les distingue,
      // et il commande l'émission des participants juste en dessous.
      //
      // `authContext.userId` porte un `User.id` pour un compte mais un
      // `Participant.id` pour un invité de lien partagé : la COLONNE se
      // branche sur la nature de la clé, comme
      // `socketio/utils/participant-resolver.ts`. Interroger `userId` avec un
      // `Participant.id` ne matcherait RIEN — une liste vide, pas une erreur,
      // donc un invité privé de toutes ses conversations en silence
      // (contre-exemple documenté : `_emitUnreadCountsSnapshot`).
      const isAnonymousViewer = authRequest.authContext.type === 'anonymous';
      const memberships = conversationIds.length > 0
        ? await prisma.participant.findMany({
            where: {
              conversationId: { in: conversationIds },
              // #14183 — une participation VIVANTE : un banni encore actif n'est
              // pas membre, ne reçoit pas son rang, et aucun client ne l'infère.
              ...PARTICIPATION_VIVANTE,
              ...(isAnonymousViewer ? { id: userId } : { userId })
            },
            // `role` en plus : c'est le titre qui ouvre l'effectif ENTIER
            // (creator/admin de la conversation) sur la ligne servie plus bas.
            // Et tout ce qui décide du PLANCHER d'historique du lecteur : cette
            // lecture est la seule du chemin qui connaisse le lecteur
            // conversation par conversation, donc la seule à pouvoir le borner.
            select: { conversationId: true, ...HISTORY_FLOOR_PARTICIPANT_SELECT }
          })
        : [];
      const memberConversationIds = new Set(memberships.map(p => p.conversationId));
      const memberRoleByConversation = new Map(memberships.map(p => [p.conversationId, p.role]));

      const viewerSeesExactCount = (conversationId: string): boolean => canViewExactMemberCount({
        platformRole: authRequest.authContext.registeredUser?.role ?? null,
        conversationRole: memberRoleByConversation.get(conversationId) ?? null
      });
      // #9630 — un avis de capture n'est jamais l'aperçu d'une ligne.
      const previewWhere = withoutCaptureNotices({ deletedAt: null });
      const memberWhere = { isActive: true };
      const relations = await loadRowRelations({
        prisma,
        conversationIds,
        seesExactCount: viewerSeesExactCount,
        preview: {
          where: previewWhere,
          orderBy: { createdAt: 'desc' },
          read: (ids) => prisma.message.findMany({ where: { id: { in: ids }, AND: [previewWhere] }, take: ids.length, include: conversationSearchPreviewInclude }),
        },
        members: {
          where: memberWhere,
          take: 5,
          read: (ids) => prisma.participant.findMany({ where: { id: { in: ids }, AND: [memberWhere] }, take: ids.length, select: conversationSearchMemberSelect }),
        },
      });
      const conversations = page.map((conversation) => ({ ...conversation, ...relations(conversation.id) }));

      // Le plancher d'historique du lecteur par conversation — fail-closed : une
      // conversation dont le plancher est ILLISIBLE perd son aperçu.
      const { floors: searchHistoryFloors, unreadableConversationIds } = await loadHistoryFloorsOrFail(prisma, memberships);
      const unreadableFloors = new Set(unreadableConversationIds);

      // Même masquage personnel que la liste (`core.ts`) : la recherche de
      // conversations rend la MÊME ligne, donc le même aperçu. Ici la route ne
      // sélectionne pas les préférences, d'où l'absence de `clearHistoryBefore`
      // dans les candidats — le résolveur charge alors les curseurs lui-même.
      const searchVisibleLastMessages = await resolveVisibleLastMessages(prisma, {
        // Cf. `core.ts` : `userId` vaut le jeton de session pour un anonyme.
        userId: authRequest.authContext.type === 'anonymous' ? null : userId,
        candidates: conversations.map(c => {
          const preview = (c as any).messages?.[0];
          return {
            conversationId: c.id,
            message: preview ? { id: preview.id, createdAt: preview.createdAt } : null
          };
        }),
        query: { include: conversationSearchPreviewInclude as unknown as Record<string, unknown> },
        historyFloors: searchHistoryFloors
      });
      for (const conversation of conversations) {
        if (unreadableFloors.has(conversation.id)) {
          (conversation as any).messages = [];
          continue;
        }
        if (!searchVisibleLastMessages.has(conversation.id)) continue;
        const replacement = searchVisibleLastMessages.get(conversation.id);
        (conversation as any).messages = replacement ? [replacement] : [];
      }

      // Compute unread counts — iter-4: appel direct par userId (2+N queries vs 4×N)
      const readStatusService = new MessageReadStatusService(prisma);


      const unreadCountMap = conversationIds.length > 0
        ? await readStatusService.getUnreadCountsForUser(userId, conversationIds)
        : new Map<string, number>();

      // Prisme Linguistique du lecteur : systemLanguage → regionalLanguage →
      // customDestinationLanguage → deviceLocale. Résolu UNE fois pour la page,
      // depuis l'utilisateur déjà chargé par le middleware d'auth — aucune
      // requête supplémentaire. `resolveUserLanguagesOrdered` est la seule
      // autorité du dépôt sur cet ordre : ne jamais le réimplémenter ici.
      // Même code que `GET /conversations` (core.ts), volontairement — les deux
      // routes servent la MÊME ligne de liste et doivent la résoudre pareil.
      const viewerPrefs = authRequest.authContext.registeredUser as
        | {
            systemLanguage?: string | null;
            regionalLanguage?: string | null;
            customDestinationLanguage?: string | null;
            deviceLocale?: string | null;
          }
        | undefined;
      const viewerLanguages = viewerPrefs
        ? resolveUserLanguagesOrdered(viewerPrefs, {
            deviceLocale: viewerPrefs.deviceLocale ?? undefined
          })
        : [];

      // Présence des expéditeurs de lastMessage : régime STRICT (2026-08-25),
      // même règle que GET /conversations (cf. core.ts) — soi/ADMIN+/ami seuls,
      // jamais la seule co-participation. La carte ne porte une entrée que
      // pour un `User.id` ; le sort d'une entrée ABSENTE est celui de
      // `presenceFor` (presence-gate) — masqué, sauf ADMIN+.
      const searchPresenceViewer = viewerFromRequest(request);
      const senderPresenceVis = await getPresenceVisibilityService(prisma).resolveForTargets(
        searchPresenceViewer,
        conversations
          .map((conversation) => (conversation.messages[0]?.sender as any)?.userId)
          .filter((uid: string | null | undefined): uid is string => !!uid)
      );

      // Transformer les conversations pour un payload léger (search)
      const results = conversations.map((conversation) => {
        const isMember = memberConversationIds.has(conversation.id);
        const displayTitle = (conversation as any).type === 'direct'
          ? (conversation.title || null)
          : (conversation.title && conversation.title.trim() !== ''
              ? conversation.title
              : generateDefaultConversationTitle(
                  conversation.participants.map((m: any) => ({
                    id: m.userId,
                    displayName: m.user?.displayName,
                    username: m.user?.username,
                    firstName: m.user?.firstName,
                    lastName: m.user?.lastName,
                  })),
                  userId
                ));

        const unreadCount = unreadCountMap.get(conversation.id) || 0;

        const msg = conversation.messages[0];
        const sender = msg?.sender as any;
        // `_count.attachments` MUST be propagated so the iOS conv-row can
        // render the "+N" badge when `attachments` above is truncated by
        // Prisma's `take: 1`. Fastify silently strips fields not declared
        // in the response schema (cf. feedback_fastify_schema_strips_fields)
        // AND a hand-mapped object like this one drops anything we don't
        // copy explicitly — both layers can blank the field. Mirror exactly
        // what `core.ts` does via `{ ...msg }`.
        // Lot 3 : `metadata` (donc `metadata.location`) est déjà récupéré par
        // le `include` Prisma ci-dessus (aucun `select` restrictif sur
        // `messages`), mais était jusqu'ici jeté par cette reconstruction
        // manuelle — la donnée était payée puis perdue. Hisser explicitement.
        // #6111 — jumeau exact du masquage de `GET /conversations` : un
        // dernier message à vue unique, flouté ou éphémère périmé ne
        // transporte plus rien de son contenu (lieu, pièces jointes, leur
        // compte compris). Identité, horloge, type et drapeaux continuent de
        // partir — ce sont eux qui qualifient le placeholder client.
        // #7545 — même prédicat que la liste et le socket : `ephemeralDuration`
        // et le chiffrement compris.
        const msgProtection = msg
          ? resolvePreviewProtection(msg as {
              isBlurred?: boolean | null;
              isViewOnce?: boolean | null;
              isEncrypted?: boolean | null;
              expiresAt?: Date | null;
              ephemeralDuration?: number | null;
              effectFlags?: number | null;
            })
          : null;
        const isMsgProtected = isPreviewWithheld(msgProtection);
        const place = isMsgProtected
          ? null
          : sharedPlaceFromMetadata((msg as { metadata?: unknown } | undefined)?.metadata);
        const lastMessage = msg ? {
          id: msg.id,
          // Même borne que `GET /conversations` : la carte d'aperçu traduite
          // ci-dessous est tronquée par `buildLastMessagePreviewTranslations`,
          // et servir l'original en entier ferait dépendre le poids de la ligne
          // de la langue du lecteur. Le contenu complet passe toujours par
          // `GET /conversations/:id/messages`.
          content: isMsgProtected ? '' : truncateMessagePreview(msg.content),
          senderId: msg.senderId,
          messageType: msg.messageType,
          createdAt: msg.createdAt,
          isBlurred: (msg as { isBlurred?: boolean | null }).isBlurred ?? false,
          isViewOnce: (msg as { isViewOnce?: boolean | null }).isViewOnce ?? false,
          expiresAt: (msg as { expiresAt?: Date | null }).expiresAt ?? null,
          effectFlags: (msg as { effectFlags?: number | null }).effectFlags ?? 0,
          sender: sender ? {
            id: sender.id,
            userId: sender.userId,
            username: sender.user?.username ?? null,
            displayName: resolveParticipantDisplayName(sender),
            avatar: resolveParticipantAvatar(sender),
            // Un expéditeur sans compte n'a pas de `user.isOnline` : cette
            // projection ne charge aucune présence pour lui, donc même révélé
            // (ADMIN), rien à servir.
            isOnline: presenceFor(searchPresenceViewer, senderPresenceVis, sender.userId).showOnline
              ? (sender.user?.isOnline ?? false)
              : false,
          } : null,
          // #16021 — la MÊME pièce que la liste : une pièce masquée, ou celle
          // d'un éphémère actif, ne part qu'avec sa nature et ses drapeaux.
          attachments: isMsgProtected
            ? []
            : (msg.attachments || []).map((attachment) => servedListPreviewAttachment(attachment, msgProtection)),
          _count: isMsgProtected ? { attachments: 0 } : (msg as any)._count,
          ...(place ? { location: place } : {}),
        } : null;

        return {
          id: conversation.id,
          identifier: conversation.identifier,
          title: displayTitle,
          type: conversation.type,
          avatar: conversation.avatar,
          banner: conversation.banner,
          isActive: conversation.isActive,
          communityId: conversation.communityId,
          // Cap 199+ : même présentation ET même droit que la liste et le
          // détail — ADMIN/BIGBOSS/MODERATOR plateforme, OU creator/admin de
          // CETTE conversation (`memberRoleByConversation`, déjà lu ci-dessus).
          ...presentMemberCount(conversation._count.participants, {
            viewerSeesExactCount: viewerSeesExactCount(conversation.id)
          }),
          // Signal d'appartenance officiel du filtre client (sélecteur de
          // transfert iOS/web) : il remplace une heuristique qui lisait le
          // tableau ci-dessous, tronqué à cinq — donc aveugle dans un salon
          // public de cinquante membres, où elle écartait à tort le salon d'un
          // membre légitime.
          isMember,
          // #14183 — le rang, comme la liste et le détail : un client qui ouvre
          // la conversation depuis cette charge lit son appartenance par lui.
          // `null` = pas membre (sémantique de `conversationMinimalSchema`).
          currentUserRole: memberRoleByConversation.get(conversation.id) ?? null,
          // Déjà chargés par le `include` ci-dessus (au plus 5) : sans cette
          // recopie, une conversation DIRECTE trouvée par la recherche arrive
          // sans titre (forcé à `null` pour les directs) ET sans personne —
          // illisible à l'écran et non déduplicable côté client.
          //
          // Réservés aux MEMBRES sur décision du user (2026-08-19) : cette
          // route rend aussi les salons `public`/`global` dont l'appelant
          // n'est pas membre, et y publier jusqu'à cinq identités (id, pseudo,
          // nom affiché) est une exposition refusée. `isMember` porte seul ce
          // que le client en tirait.
          participants: isMember
            ? (conversation.participants ?? []).map((p: any) => ({
                id: p.id,
                userId: p.userId,
                displayName: p.displayName,
                user: p.user ? { id: p.user.id, username: p.user.username, displayName: p.user.displayName } : null,
              }))
            : [],
          lastMessage,
          // Prisme Linguistique de la ligne de liste — jumeau de `core.ts`.
          // Les deux colonnes vivent dans le MÊME document Mongo que le message
          // et le `include` ci-dessus (sans `select` restrictif) les rapportait
          // déjà : la donnée était payée puis jetée par ce mapping manuel,
          // exactement comme `metadata.location` avant le Lot 3. Elles sont
          // posées au niveau CONVERSATION et non dans `lastMessage` parce que
          // c'est là que les clients les lisent
          // (`MeeshyConversation.resolvedLastMessagePreview`,
          // `formatLastMessage` côté web) et que la carte compacte
          // `{ langue: aperçu }` n'a pas la forme de `Message.translations`.
          lastMessageOriginalLanguage: isMsgProtected ? null : (msg?.originalLanguage ?? null),
          lastMessageTranslations: isMsgProtected ? null : buildLastMessagePreviewTranslations({
            translations: (msg as { translations?: unknown } | undefined)?.translations,
            originalLanguage: msg?.originalLanguage,
            viewerLanguages
          }),
          lastMessageAt: conversation.lastMessageAt,
          createdAt: conversation.createdAt,
          unreadCount,
        };
      });

      return sendSuccess(reply, results);
    } catch (error) {
      logger.error('Error searching conversations', error as Error);
      sendInternalError(reply, 'Erreur lors de la recherche de conversations');
    }
  });
}

/**
 * Surface RECHERCHE DE MESSAGES (issue #4284 — découpage de `messages.ts`,
 * 2945 lignes, en fichiers frères par responsabilité). Porte la route
 * `GET /conversations/:id/messages/search` (recherche par contenu ET
 * traductions, curseur `createdAt`, respecte le masquage personnel et le
 * plancher d'historique). Voir `messages.ts` pour le composeur
 * (`registerMessagesRoutes`), qui appelle `registerMessageSearchRoute`.
 */
import { servedLinkMetadata } from '../../services/messaging/linkTrackingAuthor';
import { withNoticeUsernames } from '../../services/messaging/noticeUsernames';
import { withCallSummaryParticipantNames } from '../../services/calls/callSummaryParticipantNames';
import { FastifyInstance } from 'fastify';
import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import { hoistLocationOnto } from '../../services/location/sharedPlace';
import { hoistStickerOnto } from '../../services/stickers/messageSticker';
import {
  applyHistoryFloor,
  historyReaderFromAuthContext,
  loadReaderHistoryFloor
} from '../../services/historyFloor';
import { hidingServedToReader } from '../../services/messaging/captureNoticeVisibility';
import { resolveParticipantAvatar, resolveParticipantDisplayName } from '@meeshy/shared/utils/participant-helpers';
import {
  loadPersonalHistoryHiding,
  applyPersonalHistoryHiding
} from '../../services/personalHistoryFilter';
import { MESSAGE_PROTECTION_SELECT, mapMessageProtectionFields } from './messages-list-query';
import { messagesWithTranslatedTerm } from './messages-list-translated-term';
import { messagesAtRestWithTerm } from './messages-list-at-rest-term';
import { messageKeysetWindow, totalMessageOrderBy, withKeysetWindow } from './messages-cursor-window';
import { isAtOrNewerThan, keysetBeforeClause } from '../../utils/keyset-cursor';
import { longScanAllowance } from '../../utils/at-rest-search-allowance';
import { AT_REST_MESSAGE_SELECT, revealAtRestRowsForWire } from '../../services/messaging/serverAtRest';
import { gatewayKeyring } from '../../services/messaging/atRestTranslationSource';
import { validatePagination } from '../../utils/pagination';
import {
  messageSchema,
  errorResponseSchema
} from '@meeshy/shared/types/api-schemas';
import type { MessagesDeRefusDAcces } from './utils/access-control';
import { ouvrirConversationLisible } from './utils/conversation-read-gate';
import type { ConversationParams } from './types';
import { sendInternalError } from '../../utils/response.js';
import { getPresenceVisibilityService } from '../../services/PresenceVisibilityService';
import { presenceMissingEntryPolicy, viewerFromRequest } from '../users/presence-gate';
import { applyPresenceVisibilityAsOffline } from '@meeshy/shared/utils/presence-visibility';
import { transformTranslationsToArray } from '../../utils/translation-transformer';
import type { UnifiedAuthRequest } from '../../middleware/auth';
import { logger } from './messages-shared';
import { apiPath } from '@meeshy/shared/api/prefix';
import { depreciee, type AdresseDepreciee } from '../../utils/deprecation.js';
import { withOrphanedSenderRepair } from '../../services/messaging/withOrphanedSenderRepair';
import { servePostReplyCitations } from '../../services/messaging/servedPostReply';
import { keepAliveForReader, withInheritedExpiry } from '../../services/messaging/quoteCascade';
import { readerParticipantIdOf } from './readerParticipant';
import { appearsInSearch, onlyDiscoverable, SEARCH_EXIT_LAW_SELECT } from '../../services/messaging/searchExitLaw';
import { readVisibleRows } from '../../services/messaging/searchVisibleRows';
import { withSearchTerm } from '../../services/messaging/searchTermMatch';
import { readerShareLinkHasExpired, refuseExpiredShareLink } from '../../services/shareLinkReadGate';
import { withoutBornMaskedQuotes } from '../../services/messaging/bornMaskedLines';
import { withoutQuotesBelowFloor } from '../../services/messaging/quoteHistoryFloor';

/**
 * Alias de `GET /conversations/:id/messages?view=search` (#4340). Reste montée
 * pour les binaires installés ; `ROUTES_SURVEILLEES` dira quand elle peut partir.
 * Le successeur ne recopie pas `q` : un en-tête `Link` ne porte pas d'espace.
 */
const ANNONCE_RECHERCHE: AdresseDepreciee = {
  depuis: '2026-11-27',
  successeur: (request) =>
    `${apiPath('/conversations')}/${encodeURIComponent((request.params as { id: string }).id)}/messages?view=search`,
};

/**
 * LES DEUX REFUS DE CETTE ROUTE NE SONT PAS LE MÊME REFUS (#4792).
 *
 * Session ABSENTE ou MORTE ⇒ 401 : montée en `optionalAuth`, cette route la
 * laissait entrer jusqu'ici puis lui répondait 403, le seul statut qu'aucun
 * client ne lit comme « rafraîchis ta session ». Non-membre ⇒ le même 404
 * qu'un identifiant inexistant (#8099).
 */
const REFUS_DE_RECHERCHE: MessagesDeRefusDAcces = {
  sansSession: 'Authentication required to search this conversation'
};

/** Les traductions trouvées d'une page : au-delà du besoin, car la mort de ce qu'elles citent en retire ensuite. */
const TRANSLATED_MATCHES = 100;

/**
 * Enregistre la route de recherche de messages dans une conversation.
 */
export function registerMessageSearchRoute(
  fastify: FastifyInstance,
  prisma: PrismaClient,
  optionalAuth: any
) {
  // ===== SEARCH MESSAGES IN CONVERSATION =====

  fastify.get<{
    Params: ConversationParams;
    Querystring: { q: string; limit?: string; cursor?: string };
  }>('/conversations/:id/messages/search', {
    schema: {
      description: 'Search messages within a conversation by content or translations',
      tags: ['conversations', 'messages'],
      summary: 'Search messages in conversation',
      params: {
        type: 'object',
        required: ['id'],
        properties: {
          id: { type: 'string', description: 'Conversation ID or identifier' }
        }
      },
      querystring: {
        type: 'object',
        required: ['q'],
        properties: {
          q: { type: 'string', description: 'Search query', minLength: 2 },
          limit: { type: 'string', description: 'Max results (default 20)' },
          cursor: { type: 'string', description: 'Message ID cursor for pagination' }
        }
      },
      response: {
        200: {
          type: 'object',
          properties: {
            success: { type: 'boolean' },
            data: { type: 'array', items: messageSchema },
            cursorPagination: {
              type: 'object',
              properties: {
                hasMore: { type: 'boolean' },
                nextCursor: { type: 'string', nullable: true },
                limit: { type: 'integer' }
              }
            }
          }
        },
        401: errorResponseSchema,
        403: errorResponseSchema,
        // #4856 — un identifiant qui ne résout à AUCUNE conversation est un
        // « je ne trouve pas », pas un refus d'accès : même verdict que la
        // vérification jumelle de `threads.ts` et `messages-read-status.ts`
        // pour ce même appel à `resolveConversationId`.
        404: errorResponseSchema,
        500: errorResponseSchema
      }
    },
    onRequest: depreciee(ANNONCE_RECHERCHE),
    preValidation: [optionalAuth]
  }, async (request, reply) => {
    try {
      const { id } = request.params;
      const { q, limit: limitStr = '20', cursor } = request.query;
      const authRequest = request as UnifiedAuthRequest;
      const userId = authRequest.authContext.userId;

      // Route the page size through the pagination SSOT (as the paged
      // `GET .../messages` above already does). The querystring schema declares
      // `limit` as a bare string with no numeric bounds, so the inline
      // `parseInt(limitStr) || 20` used to reintroduce the exact defect
      // `validatePagination` documents killing: `limit=0` falsy-coerced to a
      // full page instead of the floor of 1, and `limit=-5` flowed through as a
      // NEGATIVE Prisma `take`. Search is cursor-based, so only the limit is used.
      const { limit: searchLimit } = validatePagination('0', limitStr, { maxLimit: 50 });

      const conversationId = await ouvrirConversationLisible({
        prisma,
        reply,
        authContext: authRequest.authContext,
        identifiant: id,
        messages: REFUS_DE_RECHERCHE
      });
      if (!conversationId) {
        return;
      }
      // #7388 — la porte d'un lien de partage ÉCHU, la même que sur le fil.
      if (await readerShareLinkHasExpired(prisma, { conversationId, reader: historyReaderFromAuthContext(authRequest.authContext) })) {
        return refuseExpiredShareLink(reply);
      }

      const queryLower = q.toLowerCase().trim();

      // #25192 — le texte OU le nom d'une pièce jointe (`searchTermMatch`).
      const matchingText = withSearchTerm({ conversationId, deletedAt: null }, queryLower);

      const cursorMsg = cursor
        // Oracle d'horodatage fermé (#4177) — même défaut, même correctif que
        // sur `GET .../messages?before=` : sans `conversationId`, un id volé
        // à un AUTRE fil faisait fuiter son `createdAt` RÉEL, qui bornait
        // ensuite CETTE recherche.
        ? await prisma.message.findFirst({
            where: { id: cursor, conversationId },
            select: { createdAt: true }
          })
        : null;
      // L'ordre TOTAL `(createdAt, id)` (#16684) : une page peut s'arrêter au milieu d'une milliseconde.
      const afterCursor = (where: Prisma.MessageWhereInput): Prisma.MessageWhereInput =>
        cursor && cursorMsg
          ? withKeysetWindow(where, messageKeysetWindow({ field: 'createdAt', side: 'lower', value: cursorMsg.createdAt, id: cursor }))
          : where;
      const newestFirst = totalMessageOrderBy({ createdAt: 'desc' });

      const messageSelect = {
        id: true,
        // #14367 — de quoi ouvrir un message chiffré au repos ; le chiffré ne sort pas (`revealAtRestRowsForWire`).
        ...AT_REST_MESSAGE_SELECT,
        content: true,
        originalLanguage: true,
        messageType: true,
        // #21294 — l'origine du texte : un texte collé trouvé par recherche garde son marqueur.
        origin: true,
        translations: true,
        createdAt: true,
        senderId: true,
        // #8630 — la chaîne citée : une réponse à ce qui est mort pour le
        // lecteur ne ressort pas par recherche.
        replyToId: true,
        // Lot 1 : un résultat de recherche est une bulle complète elle
        // aussi — sans `metadata`, un message géolocalisé trouvé par
        // recherche n'affiche jamais sa position.
        metadata: true,
        // #4885 — les quatre drapeaux de protection (vue unique / flou /
        // expiration / bitfield), source unique avec `messages-list-query.ts`.
        // Sans eux un message à vue unique trouvé par recherche arrivait
        // FORWARDABLE : le garde web/iOS qui interdit le transfert lit
        // `isViewOnce`, absent de cette réponse.
        ...MESSAGE_PROTECTION_SELECT,
        ...SEARCH_EXIT_LAW_SELECT,
        sender: {
          // `sender` is a `Participant`, which has no `username`/`isOnline` of
          // its own — those live on the related `User`. Selecting `username`
          // directly on Participant throws PrismaClientValidationError and
          // 500s the whole search. Mirror the canonical message-sender select
          // (cf. pinned-messages route) and pull username via the `user`
          // relation; it is flattened back to the top level below so the
          // userMinimalSchema response serializer keeps it.
          select: {
            id: true,
            userId: true,
            displayName: true,
            avatar: true,
            type: true,
            user: { select: { id: true, username: true, displayName: true, avatar: true, isOnline: true } }
          }
        }
      };

      // La recherche est la surface la plus facile à oublier et la plus
      // révélatrice : elle rend un message par son CONTENU, donc un historique
      // effacé y ressort intégralement dès qu'on en connaît un mot.
      const personalSearchHiding = await loadPersonalHistoryHiding(prisma, {
        userId: authRequest.authContext.type === 'anonymous' ? null : userId,
        conversationId
      });
      // Même raison pour le plancher : chercher un mot est le moyen le plus
      // court de lire ce qui précède son arrivée.
      const searchReader = historyReaderFromAuthContext(authRequest.authContext);
      const searchFloor = await loadReaderHistoryFloor(prisma, { conversationId, reader: searchReader });
      // #9629 — un avis de capture ne se trouve pas par son texte chez qui ne
      // lit pas le message qu'il nomme.
      const searchHiding = await hidingServedToReader(prisma, {
        conversationId,
        reader: searchReader,
        floor: searchFloor,
        hiding: personalSearchHiding
      });

      const searched = {
        conversationId,
        base: applyHistoryFloor(onlyDiscoverable(afterCursor({ conversationId, deletedAt: null })), searchFloor),
        hiding: searchHiding,
        term: queryLower,
        mayGoLong: longScanAllowance(fastify, userId)
      };
      const withTextInClear = applyPersonalHistoryHiding(applyHistoryFloor(onlyDiscoverable(afterCursor(matchingText)), searchFloor), searchHiding);
      const readByIds = (found: readonly { readonly id: string }[]) => found.length === 0 ? [] : prisma.message.findMany({
        where: applyPersonalHistoryHiding(
          applyHistoryFloor({ conversationId, deletedAt: null, id: { in: found.map((message) => message.id) } }, searchFloor),
          searchHiding
        ),
        select: messageSelect,
        orderBy: newestFirst,
        take: found.length
      });

      // Le contenu, les traductions (#26457) et les messages chiffrés au repos (#14367), cherchés en parallèle dans tout le fil.
      const [clearMatches, { rows: atRestMatches, stoppedAt }] = await withOrphanedSenderRepair(
        { prisma, conversationIds: [conversationId] },
        () => {
          const inClear = Promise.all([
            readVisibleRows(searchLimit + 1, (after, take) => prisma.message.findMany({
              where: after ? { AND: [withTextInClear, keysetBeforeClause(after)] } : withTextInClear,
              select: messageSelect,
              orderBy: newestFirst,
              take
            })),
            messagesWithTranslatedTerm(prisma, { ...searched, wanted: TRANSLATED_MATCHES }).then(readByIds)
          ]).then(([content, translated]) => [...content.rows, ...translated.filter(appearsInSearch)]);
          return Promise.all([
            inClear,
            messagesAtRestWithTerm(prisma, { ...searched, wanted: searchLimit + 1 }, inClear)
              .then(async (scan) => ({ rows: await readByIds(scan.found), stoppedAt: scan.stoppedAt }))
          ]);
        }
      );

      // Rien de plus ancien que le dernier message ouvert : la page suivante le servira à sa place.
      const merged = [...new Map([...clearMatches, ...atRestMatches]
        .filter(appearsInSearch)
        .filter((message) => stoppedAt === null || isAtOrNewerThan(message, stoppedAt))
        .map((message) => [message.id, message] as const)).values()];

      // Sort by createdAt desc and apply limit
      merged.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1));
      // #7451 × #8630 — ce qui est mort pour CE lecteur ne ressort pas par
      // son contenu : l'éphémère échu, puis la réponse à ce qui l'est.
      // #18556 — une recherche trouve par le CONTENU : la bulle vide d'un
      // message mort pour ce lecteur n'y a aucun sens, elle n'en sort pas.
      const readerPage = await keepAliveForReader(
        prisma,
        merged,
        await readerParticipantIdOf(prisma, conversationId, authRequest.authContext),
        new Date(),
        { lapsed: 'drop' }
      );
      // #10429 — une réponse qui hérite de l'échéance de ce qu'elle cite
      // (#8630) disparaît aussi : elle ne se trouve pas plus que lui.
      const outliving = readerPage.alive.filter((msg) => !readerPage.inherited.has(msg.id));
      const pageFull = outliving.length > searchLimit;
      const opened = await revealAtRestRowsForWire(outliving.slice(0, searchLimit), gatewayKeyring(prisma));
      const results = await withoutQuotesBelowFloor(prisma, await withoutBornMaskedQuotes(prisma, authRequest.authContext.type === 'anonymous' ? null : userId, opened), () => searchFloor);

      const lastId = results.length > 0 ? results[results.length - 1].id : null;
      const nextCursor = pageFull ? lastId : stoppedAt?.id ?? null;

      // Régime STRICT (2026-08-25) : self/ADMIN+/ami seuls.
      const msgSearchPresenceViewer = viewerFromRequest(request);
      const searchMissingEntry = presenceMissingEntryPolicy(msgSearchPresenceViewer);
      const searchPresenceVis = await getPresenceVisibilityService(prisma).resolveForTargets(
        msgSearchPresenceViewer,
        results
          .map((msg: any) => msg.sender?.userId)
          .filter((uid: string | null | undefined): uid is string => !!uid)
      );

      // Transform translations JSON → array format for SDK compatibility and
      // flatten the participant `sender` (username/isOnline come from the nested
      // `user` relation) so the userMinimalSchema serializer keeps them.
      const mappedResults = results.map((msg: any) => {
        const { sender, attachments: _exitLawProjection, ...row } = msg;
        // Lot 1 : hoistLocationOnto hisse metadata.location en `location`
        // top-level — un résultat de recherche géolocalisé le perdait sinon.
        // hoistStickerOnto (#4823) : même hoist pour `metadata.sticker`.
        return hoistStickerOnto(hoistLocationOnto({
          ...row,
          // #10286 — un invité anonyme ne sert jamais sa carte de liens suivis.
          metadata: servedLinkMetadata(msg.metadata, sender),
          // #4885 — les quatre drapeaux de protection, servis à l'identique
          // de `GET .../messages` (même source, `mapMessageProtectionFields`).
          ...withInheritedExpiry(
            { id: msg.id, ...mapMessageProtectionFields(msg, readerPage.deadlines.get(msg.id)) },
            readerPage.inherited
          ),
          // #4177 — même résolution que `GET .../messages` : `msg.senderId`
          // (spread ci-dessus) est le `Participant.id` BRUT stocké en base,
          // jamais le `User.id` que les clients comparent à LEUR `userId`.
          // Servi tel quel, un résultat de recherche répondait FAUX à « est-ce
          // moi qui ai envoyé ce message ? » pour le même message que la
          // liste principale identifie correctement.
          senderId: sender?.userId ?? sender?.user?.id ?? msg.senderId,
          sender: sender ? applyPresenceVisibilityAsOffline(
            {
              id: sender.id,
              userId: sender.userId,
              displayName: resolveParticipantDisplayName(sender),
              avatar: resolveParticipantAvatar(sender),
              username: sender.user?.username ?? null,
              isOnline: sender.user?.isOnline ?? false
            },
            sender.userId ? searchPresenceVis.get(sender.userId) : undefined,
            { onMissingEntry: searchMissingEntry },
          ) : null,
          translations: msg.translations
            ? transformTranslationsToArray(msg.id, msg.translations as Record<string, any>)
            : undefined
        }));
      });

      // NOTE: Cannot use sendSuccess() — response includes a top-level `cursorPagination`
      // field that iOS SDK (MessagesSearchResponse) and web (crud.service.ts) parse at
      // root level. Migration to sendSuccess requires a coordinated client update
      // (breaking change).
      // #7950 — la citation d'une story retirée sort expurgée (une requête).
      const servedResults = await withCallSummaryParticipantNames(prisma, await withNoticeUsernames(prisma, await servePostReplyCitations(prisma, mappedResults)), { conversationId });
      reply.send({
        success: true,
        data: servedResults,
        cursorPagination: {
          hasMore: nextCursor !== null,
          nextCursor,
          limit: searchLimit
        }
      });

    } catch (error) {
      logger.error('Error searching messages', error);
      return sendInternalError(reply, 'Error searching messages');
    }
  });
}

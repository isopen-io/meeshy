/**
 * Surface LISTE de `conversations/core.ts` — `GET /conversations` : périmètre du
 * lecteur, pagination, delta-sync, ETag. La LIGNE (aperçu, présence, non-lus,
 * pont ✦) est composée par `utils/list-row-composer.ts`, que `/sync` partage.
 * Extrait de `core.ts` lors du découpage #4284 ; voir `core.ts` pour le point
 * d'entrée `registerCoreRoutes` qui appelle ce registrar.
 */
import { FastifyInstance, FastifyRequest } from 'fastify';
import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { UnifiedAuthRequest } from '../../middleware/auth';
import { changedSince, clocksAmong, loadOwnClocks } from '../../services/conversations/ownClock';
import { loadPreferenceMoves, NO_PREFERENCE_MOVES, withPreferenceMoves } from '../../services/conversations/preferenceMoves';
import type { MessageRequestListMode } from '../../services/messaging/messageRequests';
import { announcesCapability, appendVary, CLIENT_CAPABILITIES, CLIENT_CAPABILITIES_HEADER } from '../../utils/client-capabilities';
import { sendWithETag } from '../../utils/etag';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { validatePagination, buildCursorPaginationMeta } from '../../utils/pagination';
import { sendUnauthorized, sendInternalError, sendBadRequest } from '../../utils/response';
import { conversationListWithEngagementResponseSchema } from './engagement';
import { resolveListCursor } from './list-cursor';
import { rowsForDeltaReader } from './list-delta-watermark';
import { rowsForClient } from './list-identity-refs';
import { CONVERSATION_LIST_PAGINATION, conversationListQuerystringSchema } from './list-querystring';
import { loadConversationTombstones } from './utils/delta-tombstones';
import { loadRankedConversationPageAcross } from './utils/list-rank';
import { composeConversationListRows } from './utils/list-row-composer';
import type { ListRowReader } from './utils/list-row-reader';
import { conversationListRowSelect } from './utils/list-rows';
import { externalVisibilityClauses, resolveListScope } from './utils/list-viewer-scope';

const logger = enhancedLogger.child({ module: 'conversations/core' });

/** La borne d'une page delta ; absente ou illisible, la page est celle de la liste. */
const deltaBound = (updatedSince: string | undefined): Date | null => {
  const since = updatedSince ? new Date(updatedSince) : null;
  return since === null || isNaN(since.getTime()) ? null : since;
};

/**
 * Enregistre `GET /conversations` (liste paginée des conversations de
 * l'utilisateur courant).
 */
export function registerConversationListRoute(
  fastify: FastifyInstance,
  prisma: PrismaClient,
  optionalAuth: any
) {
  // Route pour obtenir toutes les conversations de l'utilisateur
  fastify.get<{ Querystring: { limit?: string; offset?: string; before?: string; includeCount?: string; type?: string; withUserId?: string; updatedSince?: string; requests?: MessageRequestListMode } }>('/conversations', {
    schema: {
      description: 'Get all conversations for the authenticated user with pagination support',
      tags: ['conversations'],
      summary: 'List user conversations',
      querystring: conversationListQuerystringSchema,
      // `403` a été RETIRÉ de cette liste avec le correctif ci-dessous : plus
      // aucun refus de cette route ne le sert. Sa garde `optionalAuth` est
      // construite `{ requireAuth: false, allowAnonymous: true }`
      // (`routes/conversations/index.ts:26`), régime sous lequel les DEUX
      // branches de refus de `createUnifiedAuthMiddleware` sont mortes — celle
      // du 401 est gardée par `options.requireAuth`, celle du 403 par
      // `!options.allowAnonymous`. Le déclarer encore décrirait un corps que
      // rien n'émet.
      response: {
        200: conversationListWithEngagementResponseSchema,
        // #6857 — la route ÉMET désormais un 400 : le `pattern` du curseur
        // `before` est appliqué par Fastify avant le handler. Le déclarer suit
        // la règle que le commentaire du 403 ci-dessus énonce à l'envers — on
        // ne décrit que des corps que la route produit, et celui-ci, elle le
        // produit.
        400: errorResponseSchema,
        401: errorResponseSchema,
        500: errorResponseSchema
      }
    },
    preValidation: [optionalAuth]
  }, async (request: FastifyRequest<{ Querystring: { limit?: string; offset?: string; before?: string; includeCount?: string; type?: string; withUserId?: string; updatedSince?: string; requests?: MessageRequestListMode } }>, reply) => {
    try {
      const authRequest = request as UnifiedAuthRequest;

      /**
       * PAS DE SESSION ⇒ 401, JAMAIS 403 (#4789, la forme de #4760 sur la route
       * la plus appelée du produit).
       *
       * Ce refus disait « Authentication required » au statut d'un refus de
       * DROIT. Les deux situations ne sont pas la même : « je ne sais pas qui tu
       * es » (401) contre « je sais qui tu es et ce n'est pas pour toi » (403).
       * Seul le second est ce que servent les dix-huit « Unauthorized access to
       * this conversation » de la surface `conversations/` (mesuré) — ils
       * refusent un NON-MEMBRE et restent 403 à juste titre.
       *
       * CE QUE LE 403 COÛTAIT, MESURÉ CLIENT PAR CLIENT.
       * `APIClient.mapUnauthorized` (`packages/MeeshySDK/.../APIClient.swift`)
       * est le site UNIQUE qui décide qu'une réponse veut dire « ta session est
       * morte », et il n'est atteint que par la branche 401 : un membre dont le
       * jeton expirait en ouvrant sa liste de conversations recevait 403, que
       * `APIClient.swift:785` traduit en `MeeshyError.forbidden` — « NOT an
       * auth/session problem » — sans jamais appeler
       * `AuthManager.handleUnauthorized()`. Aucun rafraîchissement, aucune
       * reconnexion proposée. `apps/web` rafraîchit sur 401. Android est NEUTRE
       * (`AuthExpiryInterceptor.EXPIRY_CODES = {401, 403}` contient déjà 401 —
       * il JUSTIFIE d'ailleurs son 403 en citant la phrase de CE site, ce qui
       * fait de ce commentaire-là un suivi). `apps/web-v2` portait une ligne
       * `status === 403` écrite POUR ce défaut (`lib/api/compte.ts`) ; elle
       * disparaît avec lui.
       *
       * `UNAUTHORIZED` n'est pas inventé : `ErrorCode.UNAUTHORIZED`
       * (`packages/shared/types/errors.ts`) le déclare et `ErrorStatusMap` le
       * mappe sur 401.
       *
       * LA GARDE NE REFUSE RIEN, C'EST BIEN ICI QUE ÇA SE TRANCHE :
       * `optionalAuth` est `{ requireAuth: false, allowAnonymous: true }`. Un
       * jeton absent, expiré ou révoqué arrive donc jusqu'ici avec un
       * `authContext` non authentifié — c'est le cas NOMINAL d'un retour après
       * quelques jours, pas un incident.
       */
      if (!authRequest.authContext.isAuthenticated) {
        return sendUnauthorized(reply, 'Authentication required to access conversations', { code: 'UNAUTHORIZED' });
      }

      const userId = authRequest.authContext.userId;

      // Paramètres de pagination. Default 30 (compromise between perf and
      // round-trips); max 100 to let large-account clients fetch their full
      // list in fewer pages — previously capped at 50, which forced 88+
      // conversation accounts through 2 pages and exposed pagination bugs
      // (offset stagnation, hasMore mis-reads) for any partial sync.
      // SSOT `validatePagination` clamps NaN/negative/zero: a malformed
      // querystring (`?limit=abc`, `?limit=-1`) would otherwise reach Prisma as
      // `take: NaN`/negative and throw a `PrismaClientValidationError` → HTTP 500
      // on caller-controlled input. The schema declares `limit`/`offset` as plain
      // strings (no AJV coercion), so the guard has to live here.
      const { limit, offset } = validatePagination(request.query.offset, request.query.limit, CONVERSATION_LIST_PAGINATION);
      const includeCount = request.query.includeCount === 'true';

      // OPTIMIZED: Filtres optionnels pour éviter de charger toutes les conversations
      const typeFilter = request.query.type;
      const withUserId = request.query.withUserId;
      const beforeCursor = request.query.before;
      const deltaSince = deltaBound(request.query.updatedSince);
      const isDeltaPage = deltaSince !== null;

      // === PERFORMANCE INSTRUMENTATION ===
      const perfStart = performance.now();
      const perfTimings: Record<string, number> = {};

      let t0 = performance.now();

      appendVary(reply, CLIENT_CAPABILITIES_HEADER);

      const ownClocks = await loadOwnClocks(prisma, userId);

      // Pagination par curseur — résolue DANS LE SCOPE DU LECTEUR (#6991).
      //
      // La résolution vivait ici, sans scope, et la garde `?.lastMessageAt`
      // faisait repartir la PAGE 1 en silence quand elle échouait : un appelant
      // distinguait ainsi une conversation tierce existante et active d'une qui
      // ne l'est pas. `messages-list.ts` scope son propre curseur depuis #4177
      // et son commentaire l'exige — « les deux curseurs de la même route
      // doivent se comporter pareil ici » ; c'est cette phrase qu'on honore.
      //
      // Un curseur irrecevable se REFUSE, il ne se ressert pas : c'est la page 1
      // muette qui transformait une garde manquante en canal d'observation.
      const curseur = await resolveListCursor({ prisma, beforeCursor, userId, ownClocks });
      if (curseur.genre === 'refus') {
        return sendBadRequest(reply, 'Unknown pagination cursor', { code: 'INVALID_CURSOR' });
      }
      // La borne du curseur porte sur le RANG de la ligne (#9026) : elle est posée
      // par `loadRankedConversationPageAcross`, pas sur `parts`.

      // Le PÉRIMÈTRE — ce que CE lecteur a le droit d'ouvrir (#20209), la paire demandée, la visibilité d'un DM vide
      // (Prisme 2026-08-04) et la boîte de demandes (#14107) — vit dans `utils/list-viewer-scope.ts`. Il NOMME ses
      // conversations : un filtre de relation ferait lire à chaque appel celles de toute la plateforme (#26456).
      // Ses horloges PROPRES disent ce qu'il voit et à quel rang ; celles d'un delta y ajoutent ses préférences écrites
      // depuis (#26643), qui datent une ligne sans la révéler (`preferenceMoves.ts`).
      const [scope, preferenceMoves] = await Promise.all([
        resolveListScope(prisma, { userId, withUserId, requests: request.query.requests, ownIds: [...ownClocks.keys()] }),
        deltaSince ? loadPreferenceMoves(prisma, { userId, since: deltaSince }) : NO_PREFERENCE_MOVES
      ]);
      const pageClocks = withPreferenceMoves(ownClocks, preferenceMoves);
      // #17117 — un ancien client ne reçoit pas de conversation externe (`utils/list-viewer-scope.ts`).
      const externalClauses = externalVisibilityClauses(announcesCapability(request.headers, CLIENT_CAPABILITIES.externalConversations));

      // Filtre delta-sync. TROIS consommateurs, qui doivent rester d'accord sur
      // ce que « mis à jour » veut dire :
      //   - web     : `loadConversationsDelta` (`lib/api/conversations-delta.ts`)
      //   - iOS     : `ConversationSyncEngine.deltaSyncCore`, en repli de `/sync`
      //   - Android : `ConversationCacheSource.revalidate`, en repli de `/sync`
      // « Mis à jour » = la conversation a changé pour tous, ou pour CE lecteur
      // (ses lignes masquées, ses préférences) ; un message lu sur un autre
      // appareil n'y est pas. La borne est STRICTE (`gt`) : un client qui repasse
      // son dernier `updatedAt` ne re-télécharge pas la ligne qu'il détient déjà.
      const clocksOf = scope.named.map((ids) => clocksAmong(pageClocks, ids));
      const parts = scope.parts.map((part, n): Prisma.ConversationWhereInput => ({
        ...part,
        ...(typeFilter ? { type: typeFilter } : {}),
        AND: [...externalClauses, ...(deltaSince ? [changedSince(clocksOf[n], { at: deltaSince })] : [])]
      }));

      // Le delta ci-dessus est UPSERT-ONLY : son périmètre exige une
      // conversation `isActive` et un participant actif sans `deletedForMe`,
      // donc une conversation qui SORT de la vue (fermée, quittée, bannie,
      // supprimée-pour-moi depuis un autre appareil) ne revient dans aucune
      // réponse. Sans les tombstones, seule la relecture complète la retirait du
      // cache client : 24 h sur iOS (`fullReconcileInterval`) et sur Android
      // (`ReconcilePlan`), 15 min sur le web (`FULL_RECONCILE_INTERVAL_MS`).
      //
      // Les tombstones partent EN PARALLÈLE de la page (elles ne dépendent que
      // de `since`), sont ids-only, cappées, et n'existent QUE sur une page
      // delta : le chemin chaud de l'écran de liste ne paie rien.
      //
      // Le `.catch` n'est pas une ceinture de plus sur les bretelles du module :
      // la promesse est créée ICI et attendue après la page. Tout `throw`
      // entre les deux (la page principale qui rejette, par exemple) la
      // laisserait sans écouteur — et sous le `--unhandled-rejections=throw` par
      // défaut de Node 22, un rejet non écouté termine le PROCESS. Que
      // `loadConversationTombstones` avale déjà ses erreurs est une propriété du
      // COLLABORATEUR, pas une garantie de ce site d'appel (cf. leçon 230).
      const tombstonesPromise = deltaSince
        ? loadConversationTombstones(prisma, {
            userId: authRequest.authContext.type === 'anonymous' ? null : userId,
            since: deltaSince,
            isLivingMember: (id) => scope.roleIn.has(id)
          }).catch(() => ({ ids: [] as string[], truncated: true }))
        : null;

      t0 = performance.now();
      // L'ORDRE est le RANG de la ligne (#9026) — toute activité (réaction, appel, épingle) la remonte pour
      // tous ; une page delta garde `updatedAt asc`. Raisons et fusion des deux flux : `utils/list-rank.ts`.
      const page = await loadRankedConversationPageAcross({
        prisma,
        readRows: ({ where, orderBy, skip, take }) =>
          prisma.conversation.findMany({ where, orderBy, skip, take, select: conversationListRowSelect(userId) }),
        parts,
        curseur,
        deltaOrder: isDeltaPage,
        limit,
        offset: beforeCursor ? 0 : offset,
        ownClocks: pageClocks,
        clocksOf
      });
      perfTimings.conversationsQuery = performance.now() - t0;

      t0 = performance.now();
      const reader: ListRowReader = { authContext: authRequest.authContext, viewerId: userId, roleIn: scope.roleIn, presenceChecker: fastify.presenceChecker };
      const [totalCount, conversationsWithUnreadCount] = await Promise.all([
        // Count (if requested) - skip when using cursor pagination
        (!beforeCursor && (includeCount || offset === 0))
          ? Promise.all(parts.map((where) => prisma.conversation.count({ where }))).then((counts) => counts.reduce((total, count) => total + count, 0))
          : Promise.resolve(0),
        composeConversationListRows(prisma, { rows: page, reader })
      ]);
      perfTimings.parallelQueries = performance.now() - t0;

      // Calculate hasMore. Two strategies:
      //   1. When we have a real `totalCount` (includeCount=true OR
      //      offset===0), `hasMore = offset + N < total`.
      //   2. When totalCount is a sentinel `0` (skipped to save a query),
      //      fall back to "the page is full" → `length === limit`. This
      //      is conservative: if the page is exactly full we assume there
      //      MIGHT be another, and let the next request settle it.
      // Previously, branch (1) fired even when `totalCount===0` (because
      // includeCount=false and offset>0 still skipped the count query),
      // making `hasMore` falsely false and freezing infinite scroll.
      const hasMore = totalCount > 0 && (includeCount || offset === 0)
        ? offset + conversationsWithUnreadCount.length < totalCount
        : conversationsWithUnreadCount.length === limit;

      const totalTime = performance.now() - perfStart;
      logger.debug('CONVERSATIONS_PERF', {
        conversationsQuery: perfTimings.conversationsQuery?.toFixed(2),
        parallelQueries: perfTimings.parallelQueries?.toFixed(2),
        total: totalTime.toFixed(2)
      });

      // Build cursor pagination meta
      const lastConversation = conversationsWithUnreadCount.length > 0
        ? conversationsWithUnreadCount[conversationsWithUnreadCount.length - 1]
        : null;
      const cursorPaginationMeta = buildCursorPaginationMeta(
        limit,
        conversationsWithUnreadCount.length,
        lastConversation?.id ?? null
      );

      // Jamais `sendSuccess()` : les trois clients lisent `pagination` et
      // `cursorPagination` à la RACINE de l'enveloppe (iOS
      // `ConversationListResponseBody`, web `lib/api/conversations.ts`, Android
      // `pagedApiCall`).
      const tombstones = tombstonesPromise ? await tombstonesPromise : null;

      // #23242 — un client qui garde les personnes les reçoit réduites ; `Vary: X-Meeshy-Capabilities` est déjà posé plus haut.
      const data = rowsForDeltaReader(request, await rowsForClient(fastify, prisma, request, { viewerId: userId, rows: conversationsWithUnreadCount }));
      const responseBody = {
        success: true,
        data,
        pagination: {
          limit,
          offset,
          total: totalCount,
          hasMore
        },
        cursorPagination: cursorPaginationMeta,
        // Bloc additif, présent UNIQUEMENT sur une page delta. Il entre dans le
        // corps hashé par `sendWithETag` : un 304 ne peut donc pas masquer une
        // sortie de vue qui vient d'apparaître.
        ...(tombstones
          ? {
              meta: {
                deletedConversationIds: tombstones.ids,
                deletedConversationIdsTruncated: tombstones.truncated
              }
            }
          : {})
      };
      // T15 — ETag + If-None-Match→304: don't re-send an unchanged conversation
      // list body. `sendWithETag` sets ETag + Cache-Control: private, no-cache
      // (always revalidate) and short-circuits with a body-less 304 on a match.
      if (sendWithETag(request, reply, responseBody)) return;
      reply.send(responseBody);

    } catch (error) {
      logger.error('error fetching conversations', { error });
      return sendInternalError(reply, 'Error retrieving conversations');
    }
  });
}

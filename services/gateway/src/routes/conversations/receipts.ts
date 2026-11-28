/**
 * `/conversations/:conversationId/receipts` — la COLLECTION unique des accusés
 * de réception et de lecture (#4349, suivi de #4179).
 *
 * Un accusé s'écrivait par SIX portes et se lisait par QUATRE, chacune avec sa
 * version des mêmes gardes — donc son trou : seule `delivery-receipt` vérifiait
 * qu'un `messageId` appartient à la conversation et n'est pas de l'appelant ;
 * deux lectures sur quatre appliquaient le plancher ; `markedCount` nommait DEUX
 * grandeurs ; `type: 'delivered'` n'avait aucune branche, d'où un 500.
 *
 * ## Une fusion qui RECOPIE recrée le doublon qu'elle prétend fermer
 *
 * Les unités PARTAGÉES vivent ici et les portes historiques deviennent des
 * adaptateurs : {@link resolveReceiptReader} (conversation, appartenance,
 * plancher paresseux), {@link applyReceipt} (gardes, marquage, diffusion,
 * `markedCount`) et {@link readReceipts} (`detail`, `filter`, `cursor`,
 * cardinalité). Un adaptateur ne re-décide RIEN : il traduit des paramètres
 * (`:id` contre `:conversationId`, un `type` implicite dans le chemin) et remet
 * en forme la charge HISTORIQUE que ses clients décodent déjà — en refaire une
 * garde serait la septième copie.
 *
 * ## `markedCount` a UNE définition : le nombre RÉELLEMENT FIGÉ
 *
 * `markMessagesAsRead` / `markMessagesAsReceived` rendent le compte que
 * `freezeMessageStatus` a écrit ; c'est CE nombre qui sort des cinq portes.
 * Avant, `mark-read` et `mark-as-read` servaient sous ce nom, en mode FENÊTRE,
 * le compte de NON-LUS d'AVANT marquage — voisin mais distinct (il inclut le
 * lu-mais-non-figé, exclut ce que `caughtUpToMessageId` fige sans compter, et ne
 * dit rien de la LIVRAISON). Le badge a désormais sa clé, `unreadCount`, APRÈS
 * le marquage.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest, RouteGenericInterface } from 'fastify';
import { displayUnreadCount, isUnreadCountKnown } from '../../services/unreadCountOutcome';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { z } from 'zod';
import {
  createUnifiedAuthMiddleware,
  type UnifiedAuthContext,
  type UnifiedAuthRequest,
} from '../../middleware/auth';
import { MessageReadStatusService } from '../../services/MessageReadStatusService';
import { PrivacyPreferencesService } from '../../services/PrivacyPreferencesService';
import { ConversationBridgeService } from '../../services/ConversationBridgeService';
import { broadcastReadStatus } from '../../socketio/broadcastReadStatus';
import { historyReaderFromAuthContext } from '../../services/historyFloor';
import { MarkReadBodySchema } from '../../validation/messages-schemas';
import {
  sendBadRequest,
  sendInternalError,
  sendNotFound,
  sendSuccess,
} from '../../utils/response.js';
import { sendWithETag } from '../../utils/etag';
import { enhancedLogger } from '../../utils/logger-enhanced';
import {
  RECEIPTS_MAX_WRITE_MESSAGE_IDS,
  RECEIPTS_PEOPLE_MAX_LIMIT,
  createReceiptWriteRateLimitConfig,
  type ReceiptType,
  type ReceiptParams,
  type ReceiptAliasParams,
  type DeliveryReceiptAliasParams,
  type MessageReadStatusAliasParams,
  type ReadStatusesAliasQuery,
  type ReceiptsQuery,
  ReceiptWriteBodySchema,
  type ReceiptWriteBody,
  type ReceiptOutcome,
  type ReceiptFailure,
  type ReceiptReader,
  type ReceiptContext,
} from './receipts-contracts';
import {
  served,
  FAILURES,
  receiptOutcomeSchema,
  receiptsPayloadSchema,
  conversationIdParamsSchema,
} from './receipts-schemas';

import {
  failure,
  resolveReceiptReader,
  resolveReceiptReaderFor,
  sendReceiptFailure,
} from './receipts-access';
import { readReceipts } from './receipts-read';
const logger = enhancedLogger.child({ module: 'ConversationReceiptsRoutes' });

/**
 * Ré-export — tout symbole que ce fichier exportait avant la scission #4349 /
 * #4284 (directive 2026-08-28, budget de taille des fichiers de `routes/`)
 * reste importable d'ici, sans qu'aucun importeur n'ait à changer son chemin.
 * Définitions : `./receipts-contracts`.
 */
export {
  createReceiptWriteRateLimitConfig,
  RECEIPTS_MAX_WRITE_MESSAGE_IDS,
  RECEIPTS_PEOPLE_MAX_LIMIT,
  RECEIPTS_WRITE_RATE_LIMIT_MAX,
  type ReceiptType,
  type ReceiptParams,
  type ReceiptAliasParams,
  type DeliveryReceiptAliasParams,
  type MessageReadStatusAliasParams,
  type ReadStatusesAliasQuery,
  type ReceiptsQuery,
  ReceiptWriteBodySchema,
  type ReceiptWriteBody,
  type ReceiptOutcome,
  type ReceiptFailure,
  type ReceiptReader,
  type ReceiptContext,
} from './receipts-contracts';
import { captureNoticeWithheldFrom } from '../../services/messaging/captureNoticeVisibility';
import { isGuestViewer, sendAccountRequired } from '../../services/guests/guestMemberVisibility';

/**
 * Les collaborateurs, construits UNE fois par enregistrement de plugin — comme
 * `messageReadStatusRoutes` le fait déjà, et non PAR REQUÊTE comme `mark-read`,
 * qui ré-importait le module de service à chaque appel.
 */
export function receiptContext(fastify: FastifyInstance, prisma: PrismaClient): ReceiptContext {
  return {
    prisma,
    readStatusService: new MessageReadStatusService(prisma),
    privacyPreferencesService: new PrivacyPreferencesService(prisma),
    bridgeService: new ConversationBridgeService(prisma),
    io: () => fastify.socketIOHandler?.getManager?.()?.getIO(),
    notificationService: () => fastify.notificationService,
  };
}

// ── Les gardes COMMUNES (#4349 critère 3) ─────────────────────────────────────

export interface VettedMessages {
  readonly ok: true;
  /** Les ids retenus : dans la conversation, vivants, au-dessus du plancher, pas de l'appelant. */
  readonly targeted: readonly string[];
}

/**
 * L'anti-spoof GÉNÉRALISÉ — la garde que seule `delivery-receipt` portait.
 *
 * Deux refus et une exclusion, et l'écart est délibéré :
 *
 * - id INCONNU, SUPPRIMÉ ou d'une AUTRE conversation ⇒ REFUS (404) : le silence
 *   encouragerait la forge, et `_advanceCursor` accepte un `createdAt`
 *   arbitraire sans jamais filtrer par conversation ;
 * - id ANTÉRIEUR au plancher ⇒ REFUS (404), même verdict et même texte qu'une
 *   absence : « n'existe pas » et « pas encore visible » restent indiscernables ;
 * - id dont l'appelant est l'EXPÉDITEUR ⇒ simple EXCLUSION : le client rapporte
 *   ce qu'il a AFFICHÉ, ses propres bulles comprises. `freezeMessageStatus` les
 *   écarte déjà (`senderId: { not: participantId }`) et `delivery-receipt`
 *   répondait « aucune action requise » ; refuser le lot casserait un cas normal.
 */
export async function vetReportedMessages(
  ctx: ReceiptContext,
  reader: ReceiptReader,
  messageIds: readonly string[]
): Promise<VettedMessages | ReceiptFailure> {
  if (messageIds.length === 0) return { ok: true, targeted: [] };
  if (messageIds.length > RECEIPTS_MAX_WRITE_MESSAGE_IDS) {
    return failure(400, `Trop de messageIds (maximum ${RECEIPTS_MAX_WRITE_MESSAGE_IDS})`);
  }

  const unique = [...new Set(messageIds)];
  const rows =
    (await ctx.prisma.message.findMany({
      where: { id: { in: unique }, conversationId: reader.conversationId, deletedAt: null },
      select: { id: true, senderId: true, createdAt: true },
      // La borne est DÉJÀ portée par le `in` (`unique` est refusé au-dessus de
      // RECEIPTS_MAX_WRITE_MESSAGE_IDS, juste au-dessus). Le `take` la rend
      // VISIBLE : le cliquet des `findMany` non bornés ne lit pas le `where`,
      // et une borne qu'un seul humain peut voir n'est pas une borne.
      take: RECEIPTS_MAX_WRITE_MESSAGE_IDS,
    })) ?? [];

  // Fail-CLOSED : une lecture qui n'a pas rendu AUTANT de lignes que d'ids
  // demandés n'a pas prouvé leur appartenance, quelle qu'en soit la raison.
  if (rows.length !== unique.length) return failure(404, 'Message non trouvé');

  const floor = await reader.historyFloor();
  if (floor && rows.some((row) => row.createdAt < floor)) {
    return failure(404, 'Message non trouvé');
  }

  const targeted = rows.filter((row) => row.senderId !== reader.membership.id).map((row) => row.id);
  return { ok: true, targeted };
}

// ── L'ÉCRITURE — l'unité partagée par les cinq portes ─────────────────────────
export interface ApplyReceiptParams {
  readonly authContext: UnifiedAuthContext;
  readonly conversationRef: string;
  readonly type: ReceiptType;
  readonly messageIds?: readonly string[];
  readonly caughtUpToMessageId?: string;
  readonly language?: string;
  readonly messageLanguages?: Readonly<Record<string, string>>;
}

/**
 * L'écriture unique. Les cinq portes passent ICI — aucune ne marque, ne diffuse
 * ni ne compte pour son compte.
 *
 * | `type` | ce qu'il avance | diffusé comme |
 * |---|---|---|
 * | `read` | le curseur de LECTURE (et, par implication, celui de livraison) | `read` |
 * | `received` | le curseur de LIVRAISON, toute la conversation | `received` |
 * | `delivered` | le curseur de LIVRAISON **et le gel**, bornés aux rapportés | `received` |
 *
 * `delivered` est la forme PAR MESSAGE de `received` — ce que fait déjà
 * `POST …/messages/:messageId/delivery-receipt` (NSE iOS, destinataire hors
 * ligne). Avant, le mot était accepté par `MessageStatusBodySchema` sans AUCUNE
 * branche : le gestionnaire sortait sans `reply`, que Fastify 5 transforme en
 * 500 (critère 5). `read` et `received` restent DISTINCTS — livré depuis
 * longtemps n'est pas lu —, d'où l'impossibilité de dériver `markedCount`.
 */
export async function applyReceipt(
  ctx: ReceiptContext,
  params: ApplyReceiptParams
): Promise<{ ok: true; outcome: ReceiptOutcome } | ReceiptFailure> {
  const reader = await resolveReceiptReader(ctx, params.authContext, params.conversationRef);
  if (reader.ok === false) return reader;

  const { conversationId, membership } = reader;
  const isAnonymous = params.authContext?.isAnonymous === true || params.authContext?.type === 'anonymous';
  const actorKey = params.authContext?.userId as string;

  const reported = params.messageIds;
  const hasReport = reported !== undefined || params.caughtUpToMessageId !== undefined;

  // Le raccourci « aucun non-lu → ne rien figer » ne vaut QUE sans rapport : le
  // curseur peut buter sur un trou et annoncer 0 pendant que le client affiche
  // des messages situés APRÈS. Il ne saute jamais la cascade notifications — une
  // réaction ou une mention sur un message DÉJÀ lu en a créé une, badge à 0.
  if (params.type === 'read' && !hasReport) {
    const before = await ctx.readStatusService.getUnreadCount(membership.id, conversationId);
    // #20825 — `isUnreadCountKnown`, et pas `before === 0`, parce que ce
    // raccourci RENONCE À ÉCRIRE. Le zéro de repli de `getUnreadCount` le
    // déclenchait sur un accroc base : un accusé de lecture devenait un no-op
    // silencieux, rien n'était figé, et la route répondait `200` en l'annonçant.
    // Un compteur non mesuré ne prouve RIEN, donc on fait le travail.
    if (isUnreadCountKnown(before) && before === 0) {
      Promise.resolve(
        ctx.notificationService()?.markConversationNotificationsAsRead?.(actorKey, conversationId)
      ).catch(() => {});
      return { ok: true, outcome: { type: params.type, markedCount: 0, unreadCount: 0, targetedCount: 0 } };
    }
  }

  let targeted: readonly string[] | undefined;
  if (reported !== undefined) {
    const vetted = await vetReportedMessages(ctx, reader, reported);
    if (vetted.ok === false) return vetted;
    targeted = vetted.targeted;
  }

  // « Rien à acquitter » : tout le lot RAPPORTÉ appartenait à l'appelant —
  // l'early-return de `delivery-receipt` (« Aucune action requise »), GÉNÉRALISÉ.
  // Ni écriture ni diffusion : un accusé de soi à soi n'apprend rien à personne.
  // Le lot doit être NON VIDE — `messageIds: []` dit « rien n'a été affiché »,
  // que `freezeMessageStatus` traite déjà comme significatif.
  const nothingToAcknowledge =
    reported !== undefined && reported.length > 0 &&
    targeted !== undefined && targeted.length === 0 &&
    params.caughtUpToMessageId === undefined;
  if (nothingToAcknowledge) {
    const unread = displayUnreadCount(await ctx.readStatusService.getUnreadCount(membership.id, conversationId));
    return { ok: true, outcome: { type: params.type, markedCount: 0, unreadCount: unread, targetedCount: 0 } };
  }

  // `caughtUpToMessageId` passe la MÊME garde d'appartenance : il alimente
  // `_advanceCursor` avec `resetUnreadCount: true`, donc un id forgé d'une autre
  // conversation y remettrait un badge à zéro sur une date arbitraire. Seule
  // différence : rattraper jusqu'à SON PROPRE dernier message est légitime,
  // l'exclusion « expéditeur » ne s'applique donc pas ici.
  if (params.caughtUpToMessageId !== undefined) {
    const belongs = await ctx.prisma.message.findFirst({
      where: { id: params.caughtUpToMessageId, conversationId, deletedAt: null },
      select: { id: true, createdAt: true },
    });
    if (!belongs) return failure(404, 'Message non trouvé');
    const floor = await reader.historyFloor();
    if (floor && belongs.createdAt < floor) return failure(404, 'Message non trouvé');
  }

  const markedCount = await markFor(ctx, {
    type: params.type,
    participantId: membership.id,
    conversationId,
    targeted,
    caughtUpToMessageId: params.caughtUpToMessageId,
    language: params.language,
    messageLanguages: params.messageLanguages,
  });

  // La diffusion est best-effort : un accroc Socket.IO ne doit jamais faire
  // échouer un marquage déjà écrit en base.
  try {
    await broadcastReadStatus(
      {
        io: ctx.io(),
        prisma: ctx.prisma,
        readStatusService: ctx.readStatusService,
        privacyPreferencesService: ctx.privacyPreferencesService,
        bridgeService: ctx.bridgeService,
      },
      {
        conversationId,
        participantId: membership.id,
        userId: actorKey,
        isAnonymous,
        type: params.type === 'read' ? 'read' : 'received',
        // G-5 (#7347, G-8) — le lot RÉELLEMENT figé par CETTE écriture (le
        // VETTÉ de `vetReportedMessages`, jamais le lot brut du client) :
        // `broadcastReadStatus` en tire un résumé PAR message.
        //
        // #16961 — la forme suit l'ÉCRITURE, pas le mot de l'accusé, et
        // `markFor` la décide : `read` et `delivered` figent les ids vettés (le
        // second par la FENÊTRE jusqu'à #20084) ; `received` fige le préfixe
        // en une passe, donc ses seuls ids rapportés diffuseraient MOINS que
        // l'écrit — repli agrégé, par décision. Table : doc de `messageIds`.
        messageIds: params.type === 'received' ? undefined : targeted,
      }
    );
  } catch (error) {
    logger.error('Erreur lors de la diffusion Socket.IO', error as Error);
  }

  // #20825 — repli d'AFFICHAGE, demandé et nommé. Omettre la clé serait la
  // forme juste sur le fil (le schéma ne l'exige pas), et c'est MESURÉ
  // impossible aujourd'hui : `ReceiptWriteResult.unreadCount` est déclaré
  // `Int = 0` côté Android, donc une clé absente y décode en zéro — le mal
  // qu'on évite, servi par le défaut du client. Dire l'ignorance sur une
  // RÉPONSE REST demande un troisième état côté clients : suivi #20864.
  const unreadCount = displayUnreadCount(
    await ctx.readStatusService.getUnreadCount(membership.id, conversationId)
  );
  return {
    ok: true,
    outcome: { type: params.type, markedCount, unreadCount, targetedCount: targeted?.length ?? null },
  };
}

type MarkArgs = {
  readonly type: ReceiptType;
  readonly participantId: string;
  readonly conversationId: string;
  readonly targeted?: readonly string[];
  readonly caughtUpToMessageId?: string;
  readonly language?: string;
  readonly messageLanguages?: Readonly<Record<string, string>>;
};

async function markFor(ctx: ReceiptContext, args: MarkArgs): Promise<number> {
  if (args.type === 'read') {
    const exact =
      args.targeted !== undefined ||
      args.caughtUpToMessageId !== undefined ||
      args.language !== undefined ||
      args.messageLanguages !== undefined;
    return ctx.readStatusService.markMessagesAsRead(
      args.participantId,
      args.conversationId,
      undefined,
      exact
        ? {
            messageIds: args.targeted,
            language: args.language,
            messageLanguages: args.messageLanguages,
            caughtUpToMessageId: args.caughtUpToMessageId,
          }
        : undefined
    );
  }

  // `received` : toute la conversation, en une passe. `delivered` sans aucun id
  // rapporté retombe DÉLIBÉRÉMENT sur cette forme — les deux mots nomment le
  // même curseur, seule la borne change.
  if (args.type === 'received' || args.targeted === undefined) {
    return ctx.readStatusService.markMessagesAsReceived(args.participantId, args.conversationId);
  }

  // Tout ce qui était rapporté appartenait à l'appelant : rien à livrer, et
  // surtout pas un balayage de toute la conversation qu'on n'a pas demandé.
  if (args.targeted.length === 0) return 0;

  // `delivered` : le PÉRIMÈTRE EXACT (#20084). Cette branche passait chaque id
  // en `latestMessageId` sans remplir `options.messageIds`, donc le service
  // prenait sa branche FENÊTRE et gravait tout depuis le curseur — messages
  // POSTÉRIEURS compris. Son appelant primaire est la NSE iOS (destinataire
  // HORS LIGNE), et c'est irréversible : gel write-once.
  //
  // `latestMessageId` reste VIDE : la branche exacte calcule elle-même le
  // préfixe contigu prouvé, et l'ordre de `args.targeted` vient d'un `findMany`
  // sans `orderBy`. Détail : `tasks/realtime-sync-audit-2026-11-20-20084.md`.
  return ctx.readStatusService.markMessagesAsReceived(
    args.participantId, args.conversationId, undefined, { messageIds: args.targeted }
  );
}

// ── La LECTURE — l'unité partagée ─────────────────────────────────────────────

/**
 * Options PARTAGÉES des deux adresses canoniques, exportées pour que le montage
 * et ses témoins lisent le MÊME objet.
 */
export const postReceiptsRouteSharedOptions = {
  config: { rateLimit: createReceiptWriteRateLimitConfig() },
  schema: {
    description: "Écrit un accusé pour l'appelant. `type` choisit la branche.",
    tags: ['conversations', 'receipts'],
    summary: 'Écrire un accusé',
    params: conversationIdParamsSchema,
    body: {
      type: 'object',
      required: ['type'],
      additionalProperties: false,
      properties: {
        type: { type: 'string', enum: ['read', 'received', 'delivered'] },
        messageIds: { type: 'array', items: { type: 'string' }, maxItems: RECEIPTS_MAX_WRITE_MESSAGE_IDS },
        caughtUpToMessageId: { type: 'string' },
        language: { type: 'string' },
        messageLanguages: { type: 'object', additionalProperties: { type: 'string' } },
      },
    },
    response: { 200: served(receiptOutcomeSchema), ...FAILURES },
  },
} as const;

export const getReceiptsRouteSharedOptions = {
  schema: {
    description:
      "Lit les accusés. `detail=summary` rend une carte par messageId ; `detail=people` la liste nominative paginée d'UN message.",
    tags: ['conversations', 'receipts'],
    summary: 'Lire les accusés',
    params: conversationIdParamsSchema,
    querystring: {
      type: 'object',
      properties: {
        messageIds: { type: 'string', description: 'Liste CSV, 1..100 — requise sauf scope=recent' },
        scope: { type: 'string', enum: ['recent'] },
        detail: { type: 'string', enum: ['summary', 'people'] },
        filter: { type: 'string', enum: ['all', 'read', 'delivered', 'unread'] },
        cursor: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: RECEIPTS_PEOPLE_MAX_LIMIT },
      },
    },
    response: { 200: served(receiptsPayloadSchema), ...FAILURES },
  },
} as const;

// ── Les gestionnaires — un par porte, tous adossés aux deux unités ci-dessus ───
const authContextOf = (request: FastifyRequest): UnifiedAuthContext =>
  (request as UnifiedAuthRequest).authContext;

type Handler<G extends RouteGenericInterface = RouteGenericInterface> = (
  request: FastifyRequest<G>,
  reply: FastifyReply
) => Promise<void>;

export interface ReceiptHandlers {
  readonly postReceipts: Handler<{ Params: ReceiptParams; Body: ReceiptWriteBody }>;
  readonly getReceipts: Handler<{ Params: ReceiptParams; Querystring: ReceiptsQuery }>;
  /** UNE référence pour DEUX adresses : `mark-read` et `mark-as-read`. */
  readonly markReadAlias: Handler;
  readonly markReceivedAlias: Handler;
  readonly deliveryReceiptAlias: Handler;
  readonly messageReadStatusAlias: Handler;
  readonly conversationReadStatusesAlias: Handler;
}

/** Les SEPT gestionnaires, construits une fois par plugin — jamais recopiés. */
export function receiptHandlers(ctx: ReceiptContext): ReceiptHandlers {
  const conversationRefOf = (request: FastifyRequest): string => {
    const params = request.params as Partial<ReceiptParams & ReceiptAliasParams>;
    return params.conversationId ?? params.id ?? '';
  };

  const write = async (
    request: FastifyRequest,
    reply: FastifyReply,
    params: Omit<ApplyReceiptParams, 'authContext' | 'conversationRef'>
  ): Promise<{ outcome: ReceiptOutcome } | null> => {
    const result = await applyReceipt(ctx, {
      ...params,
      authContext: authContextOf(request),
      conversationRef: conversationRefOf(request),
    });
    if (result.ok === false) {
      sendReceiptFailure(reply, result);
      return null;
    }
    return { outcome: result.outcome };
  };

  /** ABSENT = client déjà distribué → repli fenêtre. Jamais un lot VIDE. */
  const parseLegacyReadBody = (
    request: FastifyRequest
  ): z.infer<typeof MarkReadBodySchema> | null | 'invalid' => {
    if (request.body === undefined || request.body === null) return null;
    const parsed = MarkReadBodySchema.safeParse(request.body);
    return parsed.success ? parsed.data : 'invalid';
  };

  /**
   * Le `try/catch` des SEPT portes, écrit UNE fois : sept copies, ce sont sept
   * occasions d'oublier le `catch` — et un rejet non gardé sort en 500 MUET,
   * sans la ligne de journal qui dirait pourquoi.
   */
  const guarded = <G extends RouteGenericInterface>(
    journal: string,
    servi: string,
    fn: Handler<G>
  ): Handler<G> =>
    async (request, reply) => {
      try {
        await fn(request, reply);
      } catch (error) {
        logger.error(journal, error as Error);
        sendInternalError(reply, servi);
      }
    };

  return {
    postReceipts: guarded("Error writing receipt", "Erreur lors de l'écriture de l'accusé",
      async (request, reply) => {
        const parsed = ReceiptWriteBodySchema.safeParse(request.body);
        if (!parsed.success) return sendBadRequest(reply, "Corps de requête invalide pour l'accusé");
        const done = await write(request, reply, {
          type: parsed.data.type,
          messageIds: parsed.data.messageIds,
          caughtUpToMessageId: parsed.data.caughtUpToMessageId,
          language: parsed.data.language,
          messageLanguages: parsed.data.messageLanguages,
        });
        if (!done) return;
        const { type, markedCount, unreadCount } = done.outcome;
        sendSuccess(reply, { type, markedCount, unreadCount });
      }),

    getReceipts: guarded('Error reading receipts', 'Erreur lors de la lecture des accusés',
      async (request, reply) => {
        const query = request.query;
        // #10205 — la liste NOMINATIVE rendrait à un invité le roster que `/participants` lui refuse.
        if (query.detail === 'people' && isGuestViewer(authContextOf(request))) {
          return sendAccountRequired(reply, 'A Meeshy account is required to see who received a message');
        }
        const result = await readReceipts(ctx, {
          authContext: authContextOf(request),
          conversationRef: conversationRefOf(request),
          messageIds: query.messageIds,
          scope: query.scope,
          detail: query.detail,
          filter: query.filter,
          cursor: query.cursor,
          limit: query.limit,
        });
        if (result.ok === false) return sendReceiptFailure(reply, result);
        if (sendWithETag(request, reply, result.payload)) return;
        sendSuccess(reply, result.payload);
      }),

    /**
     * ADAPTATEUR — `POST /conversations/:id/mark-read` ET `…/mark-as-read` : UN
     * gestionnaire pour DEUX adresses, qui faisaient déjà le même geste avec le
     * même schéma de corps — la duplication littérale relevée par #4179.
     */
    markReadAlias: guarded('Error marking messages as read',
      'Erreur lors du marquage des messages comme lus',
      async (request, reply) => {
        const body = parseLegacyReadBody(request);
        if (body === 'invalid') {
          return sendBadRequest(reply, 'Corps de requête invalide pour le marquage de lecture');
        }
        const done = await write(request, reply, {
          type: 'read',
          messageIds: body?.messageIds,
          caughtUpToMessageId: body?.caughtUpToMessageId,
          language: body?.language,
          messageLanguages: body?.messageLanguages,
        });
        if (done) sendSuccess(reply, { markedCount: done.outcome.markedCount });
      }),

    /** ADAPTATEUR — `POST /conversations/:conversationId/mark-as-received`. */
    markReceivedAlias: guarded('Error marking messages as received',
      'Erreur lors de la mise à jour du statut de réception',
      async (request, reply) => {
        const done = await write(request, reply, { type: 'received' });
        if (done) sendSuccess(reply, { markedCount: done.outcome.markedCount });
      }),

    /**
     * ADAPTATEUR — `…/messages/:messageId/delivery-receipt`, la porte la mieux
     * gardée d'avant #4179 : c'est SON anti-spoof qui a été généralisé, pas une
     * garde inventée. Charge utile historique inchangée — la NSE iOS la décode.
     */
    deliveryReceiptAlias: guarded('Error processing delivery receipt',
      'Erreur lors de la mise à jour du statut de livraison',
      async (request, reply) => {
        const { messageId } = request.params as DeliveryReceiptAliasParams;
        const done = await write(request, reply, { type: 'delivered', messageIds: [messageId] });
        if (!done) return;
        sendSuccess(reply, {
          message: done.outcome.targetedCount === 0
            ? 'Aucune action requise'
            : 'Message marqué comme livré',
        });
      }),

    /**
     * ADAPTATEUR — `GET /messages/:messageId/read-status`. Charge utile inchangée
     * (l'agrégat de `getMessageReadStatus` ; #4179 c.9 la voue à `detail=summary`
     * côté CLIENT, hors territoire) ; ce qui est PARTAGÉ, ce sont les gardes.
     */
    messageReadStatusAlias: guarded('Error fetching message read status',
      'Erreur lors de la récupération du statut de lecture',
      async (request, reply) => {
        // #10205 — receivedBy/readBy/notSeenBy nomment tous les membres : pas pour un invité.
        if (isGuestViewer(authContextOf(request))) {
          return sendAccountRequired(reply, 'A Meeshy account is required to see who received a message');
        }
        const { messageId } = request.params as MessageReadStatusAliasParams;
        const message = await ctx.prisma.message.findUnique({
          where: { id: messageId },
          select: { id: true, conversationId: true, createdAt: true, senderId: true, messageType: true, metadata: true },
        });
        if (!message) return sendNotFound(reply, 'Message non trouvé');
        const withheld = await captureNoticeWithheldFrom(ctx.prisma, { row: message, reader: historyReaderFromAuthContext(authContextOf(request)) });
        if (withheld) return sendNotFound(reply, 'Message non trouvé');

        const reader = await resolveReceiptReaderFor(ctx, authContextOf(request), message.conversationId);
        if (reader.ok === false) {
          return sendReceiptFailure(
            reply,
            reader.status === 403 ? failure(403, 'Accès non autorisé à ce message') : reader
          );
        }

        const floor = await reader.historyFloor();
        if (floor && message.createdAt < floor) return sendNotFound(reply, 'Message non trouvé');

        sendSuccess(reply, await ctx.readStatusService.getMessageReadStatus(messageId, message.conversationId));
      }),

    /**
     * ADAPTATEUR — `GET /conversations/:conversationId/read-statuses` : même
     * calcul que `detail=summary`, remis dans sa forme historique — la carte NUE
     * `messageId → agrégat`, sans l'enveloppe `{ detail, messageIds }`.
     */
    conversationReadStatusesAlias: guarded('Error fetching conversation read statuses',
      'Erreur lors de la récupération des statuts de lecture',
      async (request, reply) => {
        const query = request.query as ReadStatusesAliasQuery;
        const result = await readReceipts(ctx, {
          authContext: authContextOf(request),
          conversationRef: conversationRefOf(request),
          messageIds: query.messageIds,
          detail: 'summary',
        });
        if (result.ok === false) return sendReceiptFailure(reply, result);
        sendSuccess(reply, result.payload.summary ?? {});
      }),
  };
}

// ── Le plugin — DEUX routes, l'écriture et la lecture ─────────────────────────
/**
 * `allowAnonymous: true` — un invité de lien est un participant de plein droit :
 * il lit, envoie, réagit, et le serveur COMPTE ses non-lus. Lui fermer la seule
 * opération qui REMET SON BADGE À ZÉRO ne pouvait que faire monter ce badge, et
 * `requireAuth: true` reste : « authentifié, avec ou sans compte ».
 */
export async function conversationReceiptsRoutes(fastify: FastifyInstance) {
  const prisma = fastify.prisma;
  if (!prisma) {
    logger.error('Missing required service: prisma');
    return;
  }

  const requiredAuth = createUnifiedAuthMiddleware(prisma, {
    requireAuth: true,
    allowAnonymous: true,
  });

  const handlers = receiptHandlers(receiptContext(fastify, prisma));

  fastify.post<{ Params: ReceiptParams; Body: ReceiptWriteBody }>(
    '/conversations/:conversationId/receipts',
    { ...postReceiptsRouteSharedOptions, preValidation: [requiredAuth] },
    handlers.postReceipts
  );

  fastify.get<{ Params: ReceiptParams; Querystring: ReceiptsQuery }>(
    '/conversations/:conversationId/receipts',
    { ...getReceiptsRouteSharedOptions, preValidation: [requiredAuth] },
    handlers.getReceipts
  );
}

/**
 * Les deux moitiés extraites au #20825 — ce fichier était à UNE ligne du
 * plafond de 1 000 que `gateway-file-size-budget` fait respecter, donc tout lot
 * qui le touchait le faisait rougir. Ré-exportées ici : les adresses publiques
 * ne changent pas, et leurs témoins non plus.
 */
export { failure, sendReceiptFailure, resolveReceiptReader, resolveReceiptReaderFor };
export {
  encodeReceiptCursor,
  decodeReceiptCursor,
  readReceipts,
  type ReceiptSummaryRow,
  type ReceiptPersonRow,
  type ReceiptsPayload,
  type ReadReceiptsParams,
} from './receipts-read';

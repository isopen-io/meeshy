/**
 * La LECTURE des accusés — `GET /conversations/:id/receipts`, ses deux formes
 * (`detail=summary`, `detail=people`), leur plancher d'historique commun et le
 * curseur de la page nominative.
 *
 * Extrait de `receipts.ts` (#20825), qui était à UNE ligne du plafond de 1 000
 * que `gateway-file-size-budget` fait respecter — tout lot qui touchait ce
 * fichier le faisait rougir. La couture est la RESPONSABILITÉ : `receipts.ts`
 * ÉCRIT un accusé (admission, gel, diffusion), ce module le LIT, et
 * `./receipts-access` porte ce que les deux demandent. Aucun comportement ne
 * change ; les symboles publics restent servis par `receipts.ts`, qui les
 * ré-exporte.
 */

import { isValidObjectId } from '@meeshy/shared/utils/object-id';
import {
  type UnifiedAuthContext,
} from '../../middleware/auth';
import { MessageReadStatusService } from '../../services/MessageReadStatusService';
import { CONVERSATION_INTROUVABLE } from './utils/access-control';
import { readDeviceServedTo } from '../../utils/read-device-visibility';
import {
  RECEIPTS_MAX_READ_MESSAGE_IDS,
  RECEIPTS_PEOPLE_DEFAULT_LIMIT,
  RECEIPTS_PEOPLE_MAX_LIMIT,
  RECEIPTS_RECENT_SCOPE_SIZE,
  type ReceiptsQuery,
  type ReceiptFailure,
  type ReceiptReader,
  type ReceiptContext,
} from './receipts-contracts';
import { failure, resolveReceiptReader } from './receipts-access';


const iso = (value: Date | null | undefined): string | null =>
  value instanceof Date ? value.toISOString() : null;

/** Les dates y sont DÉJÀ des chaînes ISO : la charge décrit le fil, pas la base. */
export interface ReceiptSummaryRow {
  readonly totalMembers: number;
  readonly receivedCount: number;
  readonly readCount: number;
  readonly deliveredToAllAt: string | null;
  readonly readByAllAt: string | null;
}

export interface ReceiptPersonRow {
  readonly participantId: string;
  readonly displayName: string;
  readonly avatar: string | null;
  readonly deliveredAt: string | null;
  readonly receivedAt: string | null;
  readonly readAt: string | null;
  readonly readDevice: string | null;
}
export interface ReceiptsPayload {
  readonly detail: 'summary' | 'people';
  readonly messageIds: readonly string[];
  readonly summary?: Readonly<Record<string, ReceiptSummaryRow>>;
  readonly people?: readonly ReceiptPersonRow[];
  readonly pagination?: {
    readonly total: number;
    readonly limit: number;
    readonly offset: number;
    readonly hasMore: boolean;
    readonly nextCursor: string | null;
  };
}

/**
 * Curseur de page nominative : un DÉCALAGE opaque — opaque parce qu'un client qui
 * fabrique `?offset=` finit par en dépendre, décalage parce que
 * `getMessageStatusDetails` découpe en mémoire (#4179) et qu'un curseur par clé
 * mentirait sur une pagination qui n'en est pas une.
 */
export const encodeReceiptCursor = (offset: number): string =>
  Buffer.from(`offset:${offset}`, 'utf8').toString('base64url');

export function decodeReceiptCursor(cursor: string | undefined): number | null {
  if (!cursor) return 0;
  const match = /^offset:(\d+)$/.exec(Buffer.from(cursor, 'base64url').toString('utf8'));
  return match ? Number(match[1]) : null;
}

/** La requête telle qu'elle arrive, plus l'identité de qui la pose. */
export type ReadReceiptsParams = Readonly<ReceiptsQuery> & {
  readonly authContext: UnifiedAuthContext;
  readonly conversationRef: string;
};

/**
 * La lecture unique : deux formes derrière `detail`, MÊME plancher pour les deux
 * — celui que trois des quatre lectures historiques n'appliquaient pas.
 * `detail=people` passe SYSTÉMATIQUEMENT par `filterReadReceiptVisible`
 * (critère 3) : un accusé NOMINATIF publie une identité et un horodatage, donc
 * `showReadReceipts` de la personne NOMMÉE décide — question qui ne se réécrit à
 * aucun site, l'avoir relue ailleurs l'a déjà fait diverger.
 *
 * Une LECTURE refusée rend le 404 d'une conversation inexistante, que la
 * conversation manque ou que l'appelant n'en soit pas membre (#8116) : la
 * distinction 403/404 de la porte commune reste celle des ÉCRITURES.
 */
export async function readReceipts(
  ctx: ReceiptContext,
  params: ReadReceiptsParams
): Promise<{ ok: true; payload: ReceiptsPayload } | ReceiptFailure> {
  const reader = await resolveReceiptReader(ctx, params.authContext, params.conversationRef);
  if (reader.ok === false) return failure(404, CONVERSATION_INTROUVABLE);

  const detail = params.detail ?? 'summary';
  const floor = await reader.historyFloor();

  const resolved = await resolveRequestedMessageIds(ctx, reader, params, floor);
  if (resolved.ok === false) return resolved;
  const messageIds = resolved.ids;

  if (detail === 'people') return readPeople(ctx, reader, params, messageIds, floor);

  const statusMap = await ctx.readStatusService.getConversationReadStatuses(
    reader.conversationId,
    [...messageIds],
    floor
  );

  const summary: Record<string, ReceiptSummaryRow> = {};
  for (const [messageId, row] of statusMap) {
    const { totalMembers, receivedCount, readCount } = row;
    summary[messageId] = {
      totalMembers,
      receivedCount,
      readCount,
      deliveredToAllAt: iso(row.deliveredToAllAt),
      readByAllAt: iso(row.readByAllAt),
    };
  }
  return { ok: true, payload: { detail: 'summary', messageIds, summary } };
}

async function resolveRequestedMessageIds(
  ctx: ReceiptContext,
  reader: ReceiptReader,
  params: ReadReceiptsParams,
  floor: Date | null
): Promise<{ ok: true; ids: readonly string[] } | ReceiptFailure> {
  if (params.scope === 'recent') {
    const rows = await ctx.prisma.message.findMany({
      where: {
        conversationId: reader.conversationId,
        deletedAt: null,
        ...(floor ? { createdAt: { gte: floor } } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: RECEIPTS_RECENT_SCOPE_SIZE,
      select: { id: true },
    });
    return { ok: true, ids: rows.map((row) => row.id) };
  }

  const parsed = (params.messageIds ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter((value) => value.length > 0);

  if (parsed.length === 0) return failure(400, 'Au moins un messageId requis');
  if (parsed.length > RECEIPTS_MAX_READ_MESSAGE_IDS) {
    return failure(400, `Trop de messageIds (maximum ${RECEIPTS_MAX_READ_MESSAGE_IDS})`);
  }
  if (!parsed.every((value) => isValidObjectId(value))) {
    return failure(400, 'Each messageId must be a valid MongoDB ObjectId');
  }
  return { ok: true, ids: parsed };
}

async function readPeople(
  ctx: ReceiptContext,
  reader: ReceiptReader,
  params: ReadReceiptsParams,
  messageIds: readonly string[],
  floor: Date | null
): Promise<{ ok: true; payload: ReceiptsPayload } | ReceiptFailure> {
  if (messageIds.length !== 1) return failure(400, 'detail=people exige exactement un messageId');

  // Même garde d'appartenance que `applyReceipt` (`caughtUpToMessageId`) :
  // le scope `recent` borne déjà `messageIds` à `reader.conversationId`
  // (`resolveRequestedMessageIds`), mais la liste EXPLICITE ne vérifie que le
  // format ObjectId. Sans cette garde, `messageIds[0]` pouvait désigner un
  // message de N'IMPORTE QUELLE conversation : `getMessageStatusDetails`
  // résout son propre `conversationId` depuis le message et ne le confronte
  // jamais à celui de l'appelant — tout lecteur authentifié pouvait lire la
  // liste NOMINATIVE (qui a reçu/lu, et quand) d'un message appartenant à
  // une conversation dont il n'est pas membre.
  const belongs = await ctx.prisma.message.findFirst({
    where: { id: messageIds[0], conversationId: reader.conversationId, deletedAt: null },
    select: { id: true },
  });
  if (!belongs) return failure(404, 'Message non trouvé');

  const offset = decodeReceiptCursor(params.cursor);
  if (offset === null) return failure(400, 'Curseur invalide');
  const limit = Math.min(params.limit ?? RECEIPTS_PEOPLE_DEFAULT_LIMIT, RECEIPTS_PEOPLE_MAX_LIMIT);

  let page: Awaited<ReturnType<MessageReadStatusService['getMessageStatusDetails']>>;
  try {
    page = await ctx.readStatusService.getMessageStatusDetails(messageIds[0], {
      offset,
      limit,
      filter: params.filter ?? 'all',
      historyFloor: floor,
    });
  } catch {
    // `getMessageStatusDetails` LÈVE « Message not found » aussi bien pour une
    // ligne absente que pour une ligne sous le plancher — même verdict des deux
    // côtés, exactement pour que les deux restent indiscernables.
    return failure(404, 'Message non trouvé');
  }

  // La garde NOMMÉE par le critère 3. `getMessageStatusDetails` écarte déjà les
  // opt-out en interne ; la repasser ICI la rend observable AU NIVEAU DE LA
  // PORTE — là où le critère la place, et où une future variante de lecture ne
  // pourra pas l'oublier.
  const rows = page.statuses;
  const identities = rows.length
    ? await ctx.prisma.participant.findMany({
        where: { id: { in: rows.map((row) => row.participantId) } },
        select: { id: true, userId: true },
        // Même raison qu'au site d'écriture : `rows` vient d'une page déjà
        // bornée (RECEIPTS_PEOPLE_MAX_LIMIT), le `take` ne fait que le DIRE.
        take: RECEIPTS_PEOPLE_MAX_LIMIT,
      })
    : [];
  const visible = new Set(
    (await ctx.readStatusService.filterReadReceiptVisible(identities)).map((row) => row.id)
  );

  const people: ReceiptPersonRow[] = rows
    .filter((row) => visible.has(row.participantId))
    .map((row) => ({
      participantId: row.participantId,
      displayName: row.displayName,
      avatar: row.avatar ?? null,
      deliveredAt: iso(row.deliveredAt),
      receivedAt: iso(row.receivedAt),
      readAt: iso(row.readAt),
      readDevice: readDeviceServedTo(row, reader.membership.id),
    }));

  const { total, limit: served, offset: from, hasMore } = page.pagination;
  return {
    ok: true,
    payload: {
      detail: 'people',
      messageIds,
      people,
      pagination: {
        total,
        limit: served,
        offset: from,
        hasMore,
        nextCursor: hasMore ? encodeReceiptCursor(offset + limit) : null,
      },
    },
  };
}

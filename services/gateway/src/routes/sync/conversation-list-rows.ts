/**
 * LA LIGNE RICHE DE `/sync` (#26660) — `?conversationRow=list` rend, pour chaque conversation changée, la ligne de
 * `GET /conversations`. Elle passe par le MÊME compositeur (`conversations/utils/list-row-composer.ts`) : `/sync` ne
 * compose aucun aperçu, aucune présence et aucun compteur de son côté.
 *
 * Deux bornes de plus que la ligne maigre, parce qu'une ligne riche coûte ce qu'elle coûte à la liste :
 * - au plus une page de liste par appel ; le reste se lit par `nextCursor` ;
 * - une conversation FERMÉE n'est pas dans la liste, donc elle n'a pas de ligne : elle sort par `deleted`.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import type { UnifiedAuthContext } from '../../middleware/auth';
import { rolesByConversation } from '../../services/conversations/memberConversations';
import { byUpdate, readPageWithOwnClocks, type OwnClocks } from '../../services/conversations/ownClock';
import { conversationListWithEngagementResponseSchema } from '../conversations/engagement';
import { rowsForClient } from '../conversations/list-identity-refs';
import { CONVERSATION_LIST_PAGINATION } from '../conversations/list-querystring';
import { composeConversationListRows } from '../conversations/utils/list-row-composer';
import { conversationListRowSelect } from '../conversations/utils/list-rows';
import { listedParticipation } from '../conversations/utils/list-viewer-scope';
import { SYNC_MAX_PAGE_BYTES, trimToByteBudget } from './budget';
import { makeSyncCollectionSchema, type SyncCollectionResult } from './schema-shared';

export const LIST_ROW = 'list';

/** Le mot qui dit au client que sa demande a été honorée. Absent : la page est faite de lignes maigres. */
export const syncConversationRowSchema = {
  type: 'string',
  description: "'list' : `added` et `modified` portent la ligne de `GET /conversations` (demandée par `?conversationRow=list`). ABSENT : lignes maigres.",
} as const;

export const syncListRowCollectionSchema = (() => {
  const collection = makeSyncCollectionSchema(conversationListWithEngagementResponseSchema.properties.data.items);
  return { ...collection, properties: { ...collection.properties, row: syncConversationRowSchema } } as const;
})();

export type ListRowRequest = {
  readonly fastify: FastifyInstance;
  readonly request: FastifyRequest;
  readonly authContext: UnifiedAuthContext;
  readonly viewerId: string;
};

export type ChangedConversations = {
  readonly rows: ReadonlyArray<{ readonly createdAt: Date; readonly served: Record<string, unknown> }>;
  readonly closed: SyncCollectionResult<never>['deleted'];
  /** La dernière ligne LUE de la page servie : le curseur repart derrière elle. */
  readonly last: { readonly id: string; readonly updatedAt: Date } | undefined;
  readonly truncated: boolean;
};

/** Les conversations de la LISTE de ce lecteur, avec son rang : ni exclue, ni quittée, ni supprimée « pour moi ». */
export const listedRoles = (prisma: PrismaClient, viewerId: string): Promise<ReadonlyMap<string, string>> =>
  rolesByConversation(prisma, listedParticipation(viewerId));

const readChanged = (prisma: PrismaClient, viewerId: string, page: { readonly clocks: OwnClocks; readonly where: Prisma.ConversationWhereInput; readonly take: number }) => {
  const read = (where: Prisma.ConversationWhereInput, { take }: { readonly take: number }) => prisma.conversation.findMany({
    where,
    select: { ...conversationListRowSelect(viewerId), closedAt: true },
    orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
    take,
  });
  return readPageWithOwnClocks({ ...page, read, compare: byUpdate });
};

export async function readListRowPage(
  prisma: PrismaClient,
  { fastify, request, authContext, viewerId }: ListRowRequest,
  { clocks, where, cap, roleIn }: {
    readonly clocks: OwnClocks;
    readonly where: Prisma.ConversationWhereInput;
    readonly cap: number;
    readonly roleIn: ReadonlyMap<string, string>;
  },
): Promise<ChangedConversations> {
  const limit = Math.min(cap, CONVERSATION_LIST_PAGINATION.maxLimit);
  const read = await readChanged(prisma, viewerId, { clocks, where, take: limit + 1 });
  const page = read.slice(0, limit);
  const listed = page.filter((row) => row.isActive).map(({ closedAt: _closedAt, ...columns }) => columns);
  const composed = await composeConversationListRows(prisma, {
    rows: listed,
    reader: { authContext, viewerId, roleIn, presenceChecker: fastify.presenceChecker },
  });
  const served = new Map((await rowsForClient(fastify, prisma, request, { viewerId, rows: composed })).map((row) => [row.id, row] as const));
  const entries = page.map((row) => ({
    row,
    served: served.get(row.id) ?? null,
  }));
  const kept = trimToByteBudget(entries.map((entry) => entry.served), SYNC_MAX_PAGE_BYTES).page.length;
  const servedEntries = entries.slice(0, kept);
  return {
    rows: servedEntries.flatMap(({ row, served: line }) => (line ? [{ createdAt: row.createdAt, served: line }] : [])),
    closed: servedEntries.flatMap(({ row, served: line }) =>
      (line ? [] : [{ id: row.id, conversationId: row.id, deletedAt: row.closedAt ?? row.updatedAt }])),
    last: servedEntries[servedEntries.length - 1]?.row,
    truncated: read.length > limit || kept < page.length,
  };
}

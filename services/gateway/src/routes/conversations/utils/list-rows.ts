/**
 * CE QU'UNE PAGE LIT PAR CONVERSATION, sans jamais passer par un `take` imbriqué.
 *
 * Avec plusieurs parents, le connecteur MongoDB de Prisma lit TOUTES les lignes
 * enfants puis tronque dans le moteur : pour trente aperçus, tous les messages
 * des trente conversations faisaient le voyage, et tous leurs membres. Ici
 * chaque conversation paie deux lectures d'identifiants, et la page deux
 * lectures groupées de lignes complètes.
 *
 * Les `where`, l'ordre et les colonnes restent ceux des `select` partagés
 * (`core-selects.ts`, `search.ts`) : rien n'est recopié. La seconde lecture repose
 * les mêmes conditions : un message effacé entre les deux n'est pas servi.
 */
import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import { MEMBER_COUNT_DISPLAY_CAP } from '@meeshy/shared/utils/member-visibility';
import { idParts } from '../../../services/conversations/memberConversations';
import { withOrphanedSenderRepair } from '../../../services/messaging/withOrphanedSenderRepair';
import { conversationListQuerySelect, type ConversationListRow } from '../core-selects';

type Identified = { readonly id: string };

/**
 * Au-delà du plafond affiché (« 199+ »), un lecteur ordinaire reçoit la même
 * réponse quel que soit l'effectif : on ne lit pas les membres suivants.
 */
const MEMBERS_READ = MEMBER_COUNT_DISPLAY_CAP + 1;

export type RowRelations<Preview, Member> = {
  readonly messages: Preview[];
  readonly participants: Member[];
  readonly _count: { participants: number };
};

export type RowRelationsRequest<Preview extends Identified, Member extends Identified> = {
  readonly prisma: PrismaClient;
  readonly conversationIds: readonly string[];
  readonly preview: {
    readonly where: Prisma.MessageWhereInput;
    readonly orderBy: Prisma.MessageOrderByWithRelationInput;
    /** Les lignes complètes de ces identifiants, sous la MÊME condition `where`. */
    readonly read: (ids: string[]) => Promise<Preview[]>;
  };
  readonly members: {
    readonly where: Prisma.ParticipantWhereInput;
    readonly take: number;
    /** Les lignes complètes de ces identifiants, sous la MÊME condition `where`. */
    readonly read: (ids: string[]) => Promise<Member[]>;
  };
  /** Ce lecteur reçoit-il l'effectif ENTIER de cette conversation ? La réponse servie doit poser la même question. */
  readonly seesExactCount: (conversationId: string) => boolean;
};

const byId = <T extends Identified>(rows: readonly T[]): ReadonlyMap<string, T> => new Map(rows.map((row) => [row.id, row]));

const rowsIn = <T extends Identified>(ids: readonly string[], rows: ReadonlyMap<string, T>): T[] =>
  ids.flatMap((id) => rows.get(id) ?? []);

export async function loadRowRelations<Preview extends Identified, Member extends Identified>(
  { prisma, conversationIds, preview, members, seesExactCount }: RowRelationsRequest<Preview, Member>,
): Promise<(conversationId: string) => RowRelations<Preview, Member>> {
  const keys = await Promise.all(conversationIds.map(async (conversationId) => {
    const memberWhere: Prisma.ParticipantWhereInput = { AND: [{ conversationId }, members.where] };
    const [last, active] = await Promise.all([
      prisma.message.findFirst({ where: { AND: [{ conversationId }, preview.where] }, orderBy: preview.orderBy, select: { id: true } }),
      prisma.participant.findMany({ where: memberWhere, take: MEMBERS_READ, select: { id: true } }),
    ]);
    const isCapped = active.length === MEMBERS_READ && seesExactCount(conversationId);
    return {
      conversationId,
      previewIds: last ? [last.id] : [],
      memberIds: active.slice(0, members.take).map((row) => row.id),
      memberCount: isCapped ? await prisma.participant.count({ where: memberWhere }) : active.length,
    };
  }));

  const previewIds = keys.flatMap((key) => key.previewIds);
  const shownIds = keys.flatMap((key) => key.memberIds);
  const [previews, shown] = await Promise.all([
    withOrphanedSenderRepair({ prisma, conversationIds }, () => preview.read(previewIds)).then(byId),
    Promise.all(idParts(shownIds).map((part) => members.read(part))).then((parts) => byId(parts.flat())),
  ]);

  const relations = new Map(keys.map(({ conversationId, previewIds, memberIds, memberCount }) => [conversationId, {
    messages: rowsIn(previewIds, previews),
    participants: rowsIn(memberIds, shown),
    _count: { participants: memberCount },
  }] as const));
  return (conversationId) => relations.get(conversationId) ?? { messages: [], participants: [], _count: { participants: 0 } };
}

/** Les colonnes de la ligne de liste, ses relations à plusieurs lignes retirées : `completeListRows` les relit. */
export const conversationListRowSelect = (viewerId: string) => {
  const { messages: _messages, participants: _participants, _count, ...columns } = conversationListQuerySelect(viewerId);
  return columns;
};

type ConversationListColumns = Prisma.ConversationGetPayload<{ select: ReturnType<typeof conversationListRowSelect> }>;

/** Les lignes de liste COMPLÈTES : aperçu, cinq premiers membres, effectif. */
export async function completeListRows(
  prisma: PrismaClient,
  { rows, viewerId, seesExactCount }: {
    readonly rows: readonly ConversationListColumns[];
    readonly viewerId: string;
    readonly seesExactCount: (conversationId: string) => boolean;
  },
): Promise<ConversationListRow[]> {
  const { messages, participants } = conversationListQuerySelect(viewerId);
  const relations = await loadRowRelations({
    prisma,
    conversationIds: rows.map((row) => row.id),
    seesExactCount,
    preview: {
      where: messages.where,
      orderBy: messages.orderBy,
      read: (ids) => prisma.message.findMany({ where: { id: { in: ids }, AND: [messages.where] }, take: ids.length, select: messages.select }),
    },
    members: {
      where: participants.where,
      take: participants.take,
      read: (ids) => prisma.participant.findMany({ where: { id: { in: ids }, AND: [participants.where] }, take: ids.length, select: participants.select }),
    },
  });
  // Dans l'ordre du `select` : l'ETag signe le JSON de la ligne, l'ordre de ses clés compris.
  return rows.map(({ userPreferences, ...columns }) => {
    const { messages: preview, participants: shown, _count } = relations(columns.id);
    return { ...columns, _count, participants: shown, userPreferences, messages: preview };
  });
}

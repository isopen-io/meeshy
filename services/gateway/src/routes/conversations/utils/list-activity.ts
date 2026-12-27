import type { ConversationActiveCall, ConversationLastReaction } from '@meeshy/shared/types/conversation-preview';
import { LAST_REACTION_SELECT, resolveConversationLastReaction, type LastReactionRow } from './last-reaction';
import { maskVerdictOf, scanReaderMasking } from '../../../services/personalMessageMasking';
import { LIVE_CALL_PARTICIPATION } from '../../../services/calls/liveCallParticipations';

/**
 * Ce qui s'est passé DEPUIS le dernier message d'une conversation (#7545) : sa
 * dernière réaction et l'appel en cours. Deux lectures BATCHÉES pour toute une
 * page de liste — jamais une requête par conversation.
 */

const LIVE_CALL_STATUSES = ['initiated', 'ringing', 'connecting', 'active', 'reconnecting'] as const;

export const ACTIVE_CALL_SELECT = {
  id: true,
  conversationId: true,
  status: true,
  startedAt: true,
  metadata: true,
  // `leftAt: null` NU sous-comptait : une égalité n'apparie pas une clé ABSENTE,
  // et les lignes d'avant l'écriture explicite de C5 n'en ont pas (#19690). La
  // loi de la participation vivante vit une seule fois, chez les appels.
  //
  // Les LIGNES plutôt qu'un `_count` filtré, et c'est une décision : `isSet`
  // dans un `_count.select.<relation>.where` n'est attesté NULLE PART dans ce
  // dépôt (les sept autres comptes filtrés portent des égalités simples), il n'y
  // a pas de MongoDB dans la CI pour l'y mesurer, et son échec serait SILENCIEUX
  // — `loadConversationListActivity` avale la lecture (`.catch(() => [])`), donc
  // la pastille « appel en cours » disparaîtrait de TOUTE la page sans une ligne
  // de journal. La forme ci-dessous est celle qu'emploie déjà `CallCleanupService`
  // (`include: { participants: { where: { OR: […isSet] } } }`), et elle coûte au
  // plus `CALL_MAX_PARTICIPANTS` identifiants par appel. Audit du cycle 180,
  // constat I.
  // #24185 — le rôle et le décroché de chaque ligne : l'appelé rejoint dès la
  // SONNERIE, seuls ceux qui ont pris part comptent (`takingPart`).
  answeredAt: true,
  participants: { where: LIVE_CALL_PARTICIPATION, select: { id: true, role: true, answeredAt: true } },
} as const;

export interface ActiveCallRow {
  readonly id: string;
  readonly status: string;
  readonly startedAt: Date;
  readonly metadata?: unknown;
  readonly answeredAt?: Date | null;
  readonly participants?: readonly LiveCallLine[] | null;
}

type LiveCallLine = { readonly id: string; readonly role?: string | null; readonly answeredAt?: Date | null };

/**
 * #24185 — qui la pastille compte : l'initiateur, et chaque ligne qui a DÉCROCHÉ
 * (`CallParticipant.answeredAt`, #18242 B1). Une ligne qui sonne encore n'est
 * pas dans l'appel. Repli : un appel décroché dont aucune ligne non initiatrice
 * n'est marquée (marque perdue) compte toutes ses lignes vivantes, comme avant.
 */
function takingPart(row: ActiveCallRow): number {
  const lines = row.participants ?? [];
  const answerers = lines.filter((line) => line.role !== 'initiator' && line.answeredAt);
  if (row.answeredAt && answerers.length === 0) return lines.length;
  return lines.filter((line) => line.role === 'initiator' || line.answeredAt).length;
}

/** `null` pour une session close — `Conversation.activeCallId` peut survivre un instant à sa fin. */
export function resolveActiveCall(row: ActiveCallRow | null | undefined): ConversationActiveCall | null {
  if (!row || !(LIVE_CALL_STATUSES as readonly string[]).includes(row.status)) return null;
  const metadata = row.metadata !== null && typeof row.metadata === 'object'
    ? (row.metadata as Record<string, unknown>)
    : {};
  return {
    id: row.id,
    kind: metadata.type === 'video' ? 'video' : 'audio',
    participantCount: takingPart(row),
    startedAt: row.startedAt.toISOString(),
  };
}

/**
 * L'appel en cours d'UNE conversation, pour sa fiche (#26649) — même forme que sur la ligne de liste. `undefined`
 * quand la lecture échoue : la fiche omet alors la clé, et le client garde sa sonde. `null` affirme « aucun appel ».
 */
export async function loadConversationActiveCall(
  prisma: { readonly callSession: { findUnique(args: unknown): Promise<unknown> } },
  activeCallId: string | null | undefined,
): Promise<ConversationActiveCall | null | undefined> {
  if (!activeCallId) return null;
  try {
    return resolveActiveCall(
      (await prisma.callSession.findUnique({ where: { id: activeCallId }, select: ACTIVE_CALL_SELECT })) as ActiveCallRow | null,
    );
  } catch {
    return undefined;
  }
}

export interface ListActivityConversation {
  readonly id: string;
  readonly lastReactionId?: string | null;
  readonly activeCallId?: string | null;
}

export interface ListActivityReader {
  readonly viewerLanguages: readonly string[];
  /** Plancher d'historique PAR conversation (arrivée tardive, historique effacé). */
  readonly historyFloorFor: (conversationId: string) => Date | null;
  /**
   * #20986 — le compte du lecteur, pour la sonde de masquage personnel.
   * `null` pour un invité de lien : il n'a aucune ligne dans ces tables.
   */
  readonly userId: string | null;
}

export interface ListActivity {
  readonly lastReaction: ConversationLastReaction | null;
  readonly activeCall: ConversationActiveCall | null;
}

export interface ListActivityPrisma {
  readonly reaction: { findMany(args: unknown): Promise<unknown[]> };
  readonly callSession: { findMany(args: unknown): Promise<unknown[]> };
  /** #20986 — « supprimer pour moi » sur un message réagi. */
  readonly userMessageDeletion: { findMany(args: unknown): Promise<Array<{ messageId: string }>> };
}

/**
 * Charge et résout l'activité d'une page de conversations. Fail-CLOSED par
 * moitié : une lecture qui échoue rend `null` pour sa moitié — une ligne sans
 * réaction ni appel reste une ligne juste, jamais une page en erreur.
 */
export async function loadConversationListActivity(
  prisma: ListActivityPrisma,
  conversations: readonly ListActivityConversation[],
  reader: ListActivityReader,
  now: Date = new Date(),
): Promise<ReadonlyMap<string, ListActivity>> {
  const reactionIds = conversations.flatMap((c) => (c.lastReactionId ? [c.lastReactionId] : []));
  const callIds = conversations.flatMap((c) => (c.activeCallId ? [c.activeCallId] : []));

  const [reactions, calls] = await Promise.all([
    reactionIds.length === 0
      ? []
      : prisma.reaction
          .findMany({ where: { id: { in: reactionIds } }, take: reactionIds.length, select: LAST_REACTION_SELECT })
          .catch(() => []),
    callIds.length === 0
      ? []
      : prisma.callSession
          .findMany({ where: { id: { in: callIds } }, take: callIds.length, select: ACTIVE_CALL_SELECT })
          .catch(() => []),
  ]);

  const reactionById = new Map((reactions as Array<LastReactionRow & { id: string }>).map((r) => [r.id, r]));
  const callById = new Map((calls as ActiveCallRow[]).map((c) => [c.id, c]));

  // #20986 — le MASQUAGE PERSONNEL des messages réagis de la page, en UNE
  // lecture indexée (`userId_messageId`).
  //
  // Elle ne lit que « supprimer pour moi », et c'est mesuré, pas supposé : ce
  // chemin replie déjà `clearHistoryBefore` dans le plancher qu'il sert par
  // conversation (`core-list.ts`, `historyFloorFor`), donc le seuil y est honoré
  // avant que cette résolution ne commence. Le chemin temps réel ne le repliait
  // nulle part — raison pour laquelle la loi doit vivre dans la RÉSOLUTION et
  // non chez un appelant, faute de quoi il y aurait un troisième écart.
  const masking = await scanReaderMasking(prisma, {
    userId: reader.userId,
    messageIds: [...reactionById.values()].map((r) => r.message.id),
  });

  return new Map(
    conversations.map((c) => {
      const reactionRow = c.lastReactionId ? reactionById.get(c.lastReactionId) : null;
      return [
        c.id,
        {
          lastReaction: resolveConversationLastReaction(
            reactionRow,
            {
              viewerLanguages: reader.viewerLanguages,
              historyFloor: reader.historyFloorFor(c.id),
              personalMask: maskVerdictOf(masking, reactionRow !== null && reactionRow !== undefined && masking.hidden.has(reactionRow.message.id)),
            },
            now,
          ),
          activeCall: resolveActiveCall(c.activeCallId ? callById.get(c.activeCallId) : null),
        },
      ];
    }),
  );
}

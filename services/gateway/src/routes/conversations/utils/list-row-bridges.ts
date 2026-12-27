/**
 * Le pont ✦ d'une page de liste (G-123) : ce que les non-lus du lecteur ont à dire, en un nombre constant de requêtes
 * pour la page. Une conversation sans non-lu ne coûte rien et n'a jamais de pont (contrat gelé §3.2, LWS-4).
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { ConversationBridge } from '@meeshy/shared/types/conversation-bridge';
import type { ConversationType } from '@meeshy/shared/types/conversation';
import { ReadingModePreferenceSchema, type ReadingModePreference } from '@meeshy/shared/types/reading-modes';
import { resolveCapabilities } from '@meeshy/shared/utils/reading-modes';
import { AgentHttpClient } from '../../../services/AgentHttpClient';
import { ConversationBridgeService, type BridgeOrchestratorInput } from '../../../services/ConversationBridgeService';
import { enhancedLogger } from '../../../utils/logger-enhanced';
import type { ConversationListRow } from '../core-selects';
import type { ReadCursorBoundary } from '../read-cursor-projection';
import { isGuestReader, type ListRowReader, type ReaderStanding } from './list-row-reader';

const logger = enhancedLogger.child({ module: 'conversations/core' });

export type ListRowBridges = ReadonlyMap<string, { readonly bridge: ConversationBridge; readonly lastReadAt?: Date }>;

type BridgePage = {
  readonly rows: readonly ConversationListRow[];
  readonly reader: ListRowReader;
  readonly standings: ReadonlyMap<string, ReaderStanding>;
  readonly unreadCounts: ReadonlyMap<string, number>;
  /** Les frontières de lecture par `Participant.id` : la même lecture que celle servie sur la ligne (R6-6). */
  readonly cursors: ReadonlyMap<string, ReadCursorBoundary>;
};

const stickyChoiceOf = (row: ConversationListRow): ReadingModePreference => {
  const parsed = ReadingModePreferenceSchema.safeParse(row.userPreferences[0]?.readingMode);
  return parsed.success ? parsed.data : 'auto';
};

/**
 * L'entrée RÉELLE de l'orchestrateur (A6). Une conversation où le lecteur n'a pas pu être résolu en est absente :
 * `lastOpenedAt: null` y affirmerait « jamais ouverte ». `activeParticipantCount: null`, jamais un `0` fabriqué. Le
 * drapeau de la Lentille vit chez le client : un client qui l'a éteint ignore `bridge`.
 */
function orchestratorInputsOf({ rows, reader, standings, cursors }: BridgePage, candidates: ReadonlySet<string>): Map<string, BridgeOrchestratorInput> {
  const now = new Date();
  return new Map(rows.flatMap((row) => {
    const standing = standings.get(row.id);
    if (!candidates.has(row.id) || !standing) return [];
    const input: BridgeOrchestratorInput = {
      lastOpenedAt: cursors.get(standing.participantId)?.lastReadAt ?? null,
      now,
      stickyChoice: stickyChoiceOf(row),
      capabilities: resolveCapabilities({
        identity: { isAnonymous: isGuestReader(reader) },
        isFlagEnabled: true,
        conversationType: row.type as ConversationType,
        activeParticipantCount: null,
      }),
      isFlagEnabled: true,
    };
    return [[row.id, input] as const];
  }));
}

/** G-127 — l'agent est OPTIONNEL : sans `AGENT_HOST`, il n'est jamais consulté. */
const agentClient = (): AgentHttpClient | undefined => {
  const host = process.env.AGENT_HOST;
  return host ? new AgentHttpClient(`http://${host}:${process.env.AGENT_HTTP_PORT || '3200'}`) : undefined;
};

/** Le pont est un confort, la liste est le produit : une panne ne retire que les ponts. */
export async function loadListRowBridges(prisma: PrismaClient, page: BridgePage): Promise<ListRowBridges> {
  const candidates = page.rows
    .map((row) => ({ conversationId: row.id, unreadCount: page.unreadCounts.get(row.id) || 0 }))
    .filter((candidate) => candidate.unreadCount > 0);
  if (candidates.length === 0) return new Map();
  try {
    const agent = agentClient();
    return await new ConversationBridgeService(prisma).buildBridgeData({
      viewerId: page.reader.viewerId,
      candidates,
      orchestratorInputs: orchestratorInputsOf(page, new Set(candidates.map((candidate) => candidate.conversationId))),
      cursorsByParticipant: new Map([...page.cursors].map(([participantId, { lastReadAt, lastReadMessageCreatedAt }]) =>
        [participantId, { lastReadAt, lastReadMessageCreatedAt }] as const)),
      ...(agent ? { agent } : {}),
    });
  } catch (error) {
    logger.warn('bridge attach failed for conversation list, serving no bridge', { error });
    return new Map();
  }
}

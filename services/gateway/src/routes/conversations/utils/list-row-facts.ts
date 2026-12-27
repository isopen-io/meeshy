/**
 * CE QU'UNE PAGE DE LISTE SAIT DE SON LECTEUR — les lectures groupées dont chaque ligne a besoin, faites une fois pour
 * toute la page : aperçus encore visibles, non-lus, frontières de lecture, présence, activité, échéances, pont ✦.
 * La composition, elle, est pure (`list-row-projection.ts`).
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { resolveUserLanguagesOrdered } from '@meeshy/shared/utils/conversation-helpers';
import { loadListViewerCapabilities } from '../../../services/conversations/obsoleteCapability';
import { getEncryptionService } from '../../../services/EncryptionService';
import { loadViewOnceConsumptions } from '../../../services/messaging/readViewOnceConsumption';
import { lazyKeyring, revealAtRestRows } from '../../../services/messaging/serverAtRest';
import { loadWithdrawnCitations } from '../../../services/messaging/servedPostReply';
import { getPresenceVisibilityService } from '../../../services/PresenceVisibilityService';
import { resolveVisibleLastMessages } from '../../../services/resolveVisibleLastMessage';
import { enhancedLogger } from '../../../utils/logger-enhanced';
import { viewerFromAuthContext } from '../../users/presence-gate';
import { conversationLastMessagePreviewSelect, type ConversationListRow } from '../core-selects';
import { loadViewerEngagementsOrEmpty } from '../engagement';
import { loadReadCursorBoundaries } from '../read-cursor-projection';
import { loadViewerBirthDate } from '../viewerWriteRestriction';
import { loadConversationListActivity } from './list-activity';
import { loadListEphemeralExpiries, loadListInheritedExpiries } from './list-ephemeral-expiry';
import { namedCallSummaryPreviews } from './list-last-message-body';
import { loadListRowBridges } from './list-row-bridges';
import { isGuestReader, resolveReaderStandings, type ListRowReader, type ReaderSeats, type ReaderStanding } from './list-row-reader';

const logger = enhancedLogger.child({ module: 'conversations/core' });

type Page = {
  readonly prisma: PrismaClient;
  readonly rows: readonly ConversationListRow[];
  readonly reader: ListRowReader;
  readonly seats: ReaderSeats;
};

/** Un invité n'a de ligne dans aucune des tables tenues par compte. */
const accountIdOf = (reader: ListRowReader): string | null => (isGuestReader(reader) ? null : reader.viewerId);

const clearedBefore = (row: ConversationListRow): Date | null => row.userPreferences?.[0]?.clearHistoryBefore ?? null;

/**
 * Les lignes, leur aperçu ramené à ce que CE lecteur peut encore lire : plancher d'historique, « effacer l'historique »,
 * « supprimer pour moi », puis le clair d'une conversation `server`/`hybrid` (#11381).
 */
export async function withVisiblePreviews({ prisma, rows, reader, seats }: Page): Promise<ConversationListRow[]> {
  const replaced = await resolveVisibleLastMessages(prisma, {
    userId: accountIdOf(reader),
    candidates: rows.map((row) => {
      const [preview] = row.messages;
      return {
        conversationId: row.id,
        message: preview ? { id: preview.id, createdAt: preview.createdAt } : null,
        clearHistoryBefore: clearedBefore(row),
      };
    }),
    query: { select: conversationLastMessagePreviewSelect as unknown as Record<string, unknown> },
    historyFloors: seats.historyFloors,
  });
  const visible = (row: ConversationListRow): ConversationListRow['messages'] => {
    if (seats.unreadableFloors.has(row.id)) return [];
    if (!replaced.has(row.id)) return row.messages;
    // La requête de reprise porte le `select` de l'aperçu : la ligne de remplacement en a la forme.
    const replacement = replaced.get(row.id) as ConversationListRow['messages'][number] | null | undefined;
    return replacement ? [replacement] : [];
  };
  const keyring = lazyKeyring(() => getEncryptionService(prisma));
  return Promise.all(rows.map(async (row) => ({ ...row, messages: await revealAtRestRows(visible(row), keyring) })));
}

async function loadReadingState({ prisma, rows, reader, seats }: Page, standings: ReadonlyMap<string, ReaderStanding>) {
  const conversationIds = rows.map((row) => row.id);
  const { MessageReadStatusService } = await import('../../../services/MessageReadStatusService.js');
  const [unreadCounts, cursors, engagements, capabilitiesOf] = await Promise.all([
    conversationIds.length > 0
      ? new MessageReadStatusService(prisma).getUnreadCountsForUser(reader.viewerId, conversationIds)
      : new Map<string, number>(),
    loadReadCursorBoundaries(prisma, [...standings.values()].map((standing) => standing.participantId)),
    loadViewerEngagementsOrEmpty(prisma, accountIdOf(reader) ?? undefined, conversationIds),
    loadListViewerCapabilities(prisma, {
      authContext: reader.authContext, conversations: rows, readerJoins: seats.rows,
      onError: (error) => logger.warn('viewer capabilities read failed', { error }),
    }),
  ]);
  return { unreadCounts, cursors, engagements, capabilitiesOf };
}

/**
 * Régime STRICT (2026-08-25) : la co-participation n'ouvre rien, seule la loi d'accès dit ce que le lecteur voit de la
 * présence d'un membre servi ou de l'auteur de l'aperçu.
 */
async function loadPresence({ prisma, rows, reader }: Page) {
  const viewer = viewerFromAuthContext(reader.authContext);
  const people = rows
    .flatMap((row) => [...row.participants.slice(0, 5).map((member) => member.userId), row.messages[0]?.sender?.userId])
    .filter((id): id is string => !!id);
  return { viewer, visibility: await getPresenceVisibilityService(prisma).resolveForTargets(viewer, people) };
}

/** Le Prisme du lecteur, résolu une fois pour la page depuis le compte déjà chargé par le middleware. */
const languagesOf = ({ authContext }: ListRowReader): readonly string[] => {
  const account = authContext.registeredUser as Parameters<typeof resolveUserLanguagesOrdered>[0] & { readonly deviceLocale?: string | null } | undefined;
  return account ? resolveUserLanguagesOrdered(account, { deviceLocale: account.deviceLocale ?? undefined }) : [];
};

const NO_HISTORY_READABLE = new Date(8.64e15);

const loadActivity = ({ prisma, rows, reader, seats }: Page, viewerLanguages: readonly string[]) => {
  const cleared = new Map(rows.map((row) => [row.id, clearedBefore(row)] as const));
  return loadConversationListActivity(prisma, rows, {
    viewerLanguages,
    userId: reader.viewerId ?? null,
    historyFloorFor: (conversationId) => {
      if (seats.unreadableFloors.has(conversationId)) return NO_HISTORY_READABLE;
      const floors = [seats.historyFloors.get(conversationId), cleared.get(conversationId)].filter((d): d is Date => d instanceof Date);
      return floors.length === 0 ? null : new Date(Math.max(...floors.map((d) => d.getTime())));
    },
  });
};

/** #7451, #7594, #8630 — ce que le dernier message devient POUR CE LECTEUR : son échéance, sa vue unique, ce qu'il cite. */
async function loadPreviewDeadlines({ prisma, rows, seats }: Page) {
  const previews = rows.map((row) => ({ conversationId: row.id, message: row.messages[0] }));
  const [servedExpiry, viewOnceConsumed, quotedDeaths] = await Promise.all([
    loadListEphemeralExpiries(prisma, previews, seats.participantIdIn),
    loadViewOnceConsumptions(
      prisma,
      previews.flatMap(({ conversationId, message }) => {
        const participantId = seats.participantIdIn(conversationId);
        return message?.isViewOnce && participantId ? [{ messageId: message.id, participantId }] : [];
      }),
      (error) => logger.warn('view-once consumption read failed', { error }),
    ),
    loadListInheritedExpiries(prisma, previews, seats.participantIdIn),
  ]);
  return { servedExpiry, viewOnceConsumed, quotedDeaths };
}

export async function loadListRowFacts(page: Page) {
  const { prisma, rows, reader, seats } = page;
  const namedCallPreviews = await namedCallSummaryPreviews(prisma, rows.flatMap((row) => row.messages));
  const standings = resolveReaderStandings(rows, seats, reader);
  const reading = await loadReadingState(page, standings);
  const presence = await loadPresence(page);
  const languages = languagesOf(reader);
  const activity = await loadActivity(page, languages);
  const deadlines = await loadPreviewDeadlines(page);
  const bridges = await loadListRowBridges(prisma, { rows, reader, standings, unreadCounts: reading.unreadCounts, cursors: reading.cursors });
  const withdrawnCitations = await loadWithdrawnCitations(prisma, rows.map((row) => row.messages[0]));
  const birthDate = await loadViewerBirthDate(prisma, {
    userId: reader.viewerId,
    isAnonymous: isGuestReader(reader),
    conversationTypes: rows.map((row) => row.type),
  });
  return {
    ...reading, ...deadlines, reader, seats, standings, namedCallPreviews, presence, languages, activity, bridges,
    withdrawnCitations, birthDate, now: new Date(),
  };
}

export type ListRowFacts = Awaited<ReturnType<typeof loadListRowFacts>>;

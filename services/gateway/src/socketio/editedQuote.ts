import type { PrismaClient } from '@meeshy/shared/prisma/client';
import {
  attachmentFullSelect,
  MESSAGE_ATTACHMENT_ORDER,
  QUOTED_VISUAL_ATTACHMENT_COUNT,
} from '../services/attachments/attachmentIncludes';
import { ADMITTED_FILE_READER_WHERE, LINKED_READER_SELECT, withoutDeadShareLinks } from '../services/attachments/fileReaderAdmission';
import { readerFileUrlSignerFromEnv } from '../services/attachments/readerFileSignature';
import { hoistLocationOnto } from '../services/location/sharedPlace';
import { attachmentReplyToFromMetadata } from '../services/messaging/attachmentReplySnapshot';
import { quotedMessageIsProtected, servedQuote } from '../services/messaging/servedQuotedMessage';
import { AT_REST_MESSAGE_SELECT, isServerAtRestMode, revealAtRest, type AtRestKeyring } from '../services/messaging/serverAtRest';
import { withOrphanedSenderRepair } from '../services/messaging/withOrphanedSenderRepair';
import { enhancedLogger } from '../utils/logger-enhanced';
import type { SealedQuoteAudience } from './quotedEphemeralAudience';
import { PLAN_UNAVAILABLE } from './planOutcome';
import { readerSignedPlanForMessageIdBestEffort, signedQuotedReply, type ReaderSignedPlanOutcome } from './readerSignedDelivery';

const logger = enhancedLogger.child({ module: 'EditedQuote' });

/**
 * #26098 — la citation que porte une MODIFICATION.
 *
 * Les Android déjà livrés remplacent toute la ligne par la charge reçue : sans
 * `replyTo`, la bulle perd ce qu'elle citait. `row` est la ligne citée brute,
 * seule à dire si ses pièces se signent par lecteur ; `replyTo` est ce qui part,
 * sous la forme de `message:new`. Les deux voyagent ensemble pour qu'un
 * transport ne puisse pas servir l'une sans signer d'après l'autre.
 *
 * `atRest` : le cité est chiffré au repos, donc la file hors ligne scelle la
 * charge même quand la réponse, elle, ne l'est pas.
 *
 * `replyTo` à `null` : le cité est au bout de sa durée de vie (#26334), la
 * modification part en disant qu'il n'y a plus rien à en montrer.
 */
export type EditedQuote = { readonly row: object; readonly replyTo: Record<string, unknown> | null; readonly atRest: boolean };

const QUOTED_ROW_SELECT = {
  id: true,
  senderId: true,
  content: true,
  originalLanguage: true,
  messageType: true,
  createdAt: true,
  deletedAt: true,
  expiresAt: true,
  lifetimeEndsAt: true,
  ephemeralDuration: true,
  isViewOnce: true,
  isBlurred: true,
  effectFlags: true,
  translations: true,
  metadata: true,
  ...AT_REST_MESSAGE_SELECT,
  sender: {
    select: {
      id: true,
      userId: true,
      displayName: true,
      nickname: true,
      avatar: true,
      type: true,
      user: { select: { username: true, firstName: true, lastName: true } },
    },
  },
  attachments: { select: attachmentFullSelect, orderBy: MESSAGE_ATTACHMENT_ORDER, take: 4 },
  ...QUOTED_VISUAL_ATTACHMENT_COUNT,
} as const;

const readQuotedRow = (prisma: PrismaClient, message: { readonly replyToId: string; readonly conversationId: string }) =>
  withOrphanedSenderRepair({ prisma, conversationIds: [message.conversationId] }, () =>
    prisma.message.findUnique({ where: { id: message.replyToId }, select: QUOTED_ROW_SELECT }));

type QuotedRow = NonNullable<Awaited<ReturnType<typeof readQuotedRow>>>;

/** L'expéditeur aplati de `message:new`. Un message protégé ne dit rien de son lieu : la carte brute ne part jamais. */
function quotedIdentity(row: QuotedRow): Record<string, unknown> {
  const { sender } = row;
  const place = quotedMessageIsProtected(row) ? {} : hoistLocationOnto({ metadata: row.metadata });
  return {
    id: row.id,
    conversationId: row.conversationId,
    senderId: row.senderId,
    content: row.content,
    originalLanguage: row.originalLanguage || 'fr',
    messageType: row.messageType || 'text',
    createdAt: row.createdAt,
    ...place,
    metadata: undefined,
    sender: sender
      ? {
          id: sender.id,
          userId: sender.userId,
          displayName: sender.nickname || sender.displayName,
          avatar: sender.avatar,
          type: sender.type,
          username: sender.user?.username,
          firstName: sender.user?.firstName || '',
          lastName: sender.user?.lastName || '',
        }
      : undefined,
  };
}

/**
 * `null` : rien n'est cité, ou la citation ne s'établit pas (ligne ou échéances
 * illisibles, autre conversation). La modification part alors sans `replyTo`,
 * que le client garde — jamais une citation inventée, jamais une modification
 * refusée pour elle.
 */
export async function loadEditedQuote(params: {
  readonly prisma: PrismaClient;
  readonly message: { readonly replyToId?: string | null; readonly conversationId: string; readonly metadata?: unknown };
  readonly audience: SealedQuoteAudience;
  readonly keyring: AtRestKeyring;
}): Promise<EditedQuote | null> {
  const { prisma, message, audience, keyring } = params;
  const { replyToId, conversationId } = message;
  if (!replyToId || !audience.deathsComplete) return null;
  try {
    const stored = await readQuotedRow(prisma, { replyToId, conversationId });
    if (!stored || stored.id !== replyToId || stored.conversationId !== conversationId) return null;
    const row = await revealAtRest(stored, keyring);
    const replyTo = servedQuote(quotedIdentity(row), row, { attachmentReplyTo: attachmentReplyToFromMetadata(message.metadata) });
    return { row, replyTo, atRest: replyTo !== null && isServerAtRestMode(stored.encryptionMode) };
  } catch (error) {
    logger.warn('quoted message unreadable — the edit leaves without its quote', { quotedMessageId: replyToId, error });
    return null;
  }
}

export const withEditedQuote = <P extends object>(payload: P, quote: EditedQuote | null | undefined): P =>
  quote ? { ...payload, replyTo: quote.replyTo } : payload;

/**
 * Le plan de remise d'une modification, et la citation qu'elle garde. Quand les
 * destinataires d'une pièce CITÉE sont illisibles, c'est la citation qui reste
 * dehors : la modification part comme si elle ne citait rien.
 */
export async function planEditedDelivery(
  prisma: Parameters<typeof readerSignedPlanForMessageIdBestEffort>[0],
  input: { readonly conversationId: string; readonly messageId: string; readonly attachments: unknown; readonly quote: EditedQuote | null | undefined },
  onError: (error: unknown) => void,
): Promise<{ readonly plan: ReaderSignedPlanOutcome; readonly quote: EditedQuote | null }> {
  const { quote = null, ...edit } = input;
  const plan = await readerSignedPlanForMessageIdBestEffort(prisma, { ...edit, quoted: quote?.row }, onError);
  if (plan !== PLAN_UNAVAILABLE || !quote) return { plan, quote };
  return { plan: await readerSignedPlanForMessageIdBestEffort(prisma, edit, onError), quote: null };
}

/** Le participant de l'éditeur, s'il est ENCORE admis : l'auteur garde 24 h pour modifier après son départ ou son bannissement. */
async function admittedEditorId(
  prisma: Pick<PrismaClient, 'participant' | 'conversationShareLink'>,
  where: { readonly conversationId: string; readonly userId: string },
  now: Date,
): Promise<string | null> {
  const participant = await prisma.participant.findFirst({
    where: { ...where, ...ADMITTED_FILE_READER_WHERE },
    select: { id: true, userId: true, ...LINKED_READER_SELECT },
  });
  const [admitted] = participant ? await withoutDeadShareLinks(prisma, [participant], now) : [];
  return admitted?.id ?? null;
}

/**
 * La réponse HTTP à l'ÉDITEUR, ses pièces citées signées pour lui. Le cité est
 * relu TEL QU'IL EST : à qui a quitté la conversation, rien de lui ne part.
 */
export async function withEditedQuoteForEditor<P extends object>(
  payload: P,
  params: {
    readonly prisma: Pick<PrismaClient, 'participant' | 'conversationShareLink'>;
    readonly quote: EditedQuote | null;
    readonly conversationId: string;
    readonly userId: string;
  },
): Promise<P> {
  const { prisma, quote, conversationId, userId } = params;
  if (!quote) return payload;
  try {
    const now = new Date();
    const participantId = await admittedEditorId(prisma, { conversationId, userId }, now);
    if (!participantId) return payload;
    const replyTo = quote.replyTo && signedQuotedReply(quote.replyTo, { quoted: quote.row, participantId, signer: readerFileUrlSignerFromEnv(now) });
    return withEditedQuote(payload, { ...quote, replyTo });
  } catch (error) {
    logger.warn('editor participation unreadable — the response leaves without the quote', { conversationId, error });
    return payload;
  }
}

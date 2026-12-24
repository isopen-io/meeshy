/**
 * CE QUE L'ADMINISTRATION LIT D'UN MESSAGE SIGNALÉ (#26371) : une loi, pour la
 * file des signalements et pour le dossier d'un compte. Elles en tenaient chacune
 * une : la file taisait l'extrait d'une menace échue, le dossier servait en entier
 * un message supprimé, chiffré ou à vue unique.
 *
 * | le message                                                      | lecture   |
 * |-----------------------------------------------------------------|-----------|
 * | encore servi à ses lecteurs                                     | `whole`   |
 * | protégé (vue unique, flou, chiffré, éphémère consommé)          | `none`    |
 * | tu par sa durée de vie, ou par l'obsolescence de sa conversation (#14689), signalement OUVERT | `excerpt` |
 * | le même, signalement clos                                       | `none`    |
 * | retiré par son auteur ou par la modération                      | `none`    |
 *
 * Un retrait VOULU ne se contourne pas en signalant : il se reconnaît à ce que son
 * instant n'est ni celui du balayage (`lifetimeAnnouncedAt`, écrit avec `deletedAt`)
 * ni celui de la conversation.
 */
import { isWithinMessageLifetime } from '@meeshy/shared/utils/message-lifetime';
import { OPEN_REPORT_STATUSES } from '../../services/reports/priorityQueue';
import { messageContentIsProtected, messageContentProtectionSelect, type MessageProtectionFields } from './media-protection';

const EXCERPT_LENGTH = 120;
const OPEN_STATUSES: ReadonlySet<string> = new Set(OPEN_REPORT_STATUSES);

const isOpenReport = (status: string | null | undefined): boolean => OPEN_STATUSES.has(status ?? '');

/** Ce qu'une requête de message doit ramener pour que la loi tranche. */
export const reportedMessageReadingSelect = {
  deletedAt: true,
  lifetimeEndsAt: true,
  lifetimeAnnouncedAt: true,
  ...messageContentProtectionSelect,
} as const;

/** Ce qu'une requête de conversation doit ramener, pour l'obsolescence. */
export const conversationObsolescenceSelect = { deletedAt: true, purgeAfter: true } as const;

type ReportedMessageRow = MessageProtectionFields & {
  readonly deletedAt: Date | null;
  readonly lifetimeEndsAt?: Date | null;
  readonly lifetimeAnnouncedAt?: Date | null;
};

type ConversationObsolescence = { readonly deletedAt?: Date | null; readonly purgeAfter?: Date | null };

export type ReportedMessageReading = 'whole' | 'excerpt' | 'none';

const sameInstant = (one: Date | null | undefined, other: Date): boolean => one != null && one.getTime() === other.getTime();

/** Tu sans avoir été retiré : par le balayage de sa durée de vie, ou par l'obsolescence de sa conversation. */
const wasSilenced = (row: ReportedMessageRow, deletedAt: Date, conversation: ConversationObsolescence | null | undefined): boolean =>
  sameInstant(row.lifetimeAnnouncedAt, deletedAt)
  || (conversation?.purgeAfter != null && sameInstant(conversation.deletedAt, deletedAt));

export function reportedMessageReading({ message, conversation, reportStatus, now = new Date() }: {
  readonly message: ReportedMessageRow;
  readonly conversation: ConversationObsolescence | null | undefined;
  readonly reportStatus: string | null | undefined;
  readonly now?: Date;
}): ReportedMessageReading {
  if (messageContentIsProtected(message)) return 'none';
  if (message.deletedAt === null && isWithinMessageLifetime(message, now)) return 'whole';
  if (message.deletedAt !== null && !wasSilenced(message, message.deletedAt, conversation)) return 'none';
  return isOpenReport(reportStatus) ? 'excerpt' : 'none';
}

/** L'extrait d'un contenu signalé, quel que soit son genre. */
export const reportExcerpt = (text: string | null | undefined): string | null => {
  const trimmed = text?.trim();
  if (!trimmed) return null;
  return trimmed.length > EXCERPT_LENGTH ? `${trimmed.slice(0, EXCERPT_LENGTH)}…` : trimmed;
};

/**
 * TU, OU RETIRÉ ? `deletedAt` dit qu'un message n'est plus servi, jamais pourquoi.
 *
 * Son instant le dit : celui du balayage de sa durée de vie (`lifetimeAnnouncedAt`,
 * écrit avec `deletedAt`), ou celui où sa conversation est devenue obsolète
 * (#14689). À tout autre instant, son auteur ou la modération l'a retiré : ce
 * retrait est VOULU, et rien ne le contourne, pas même un signalement (#26371).
 */
export const CONVERSATION_OBSOLESCENCE_SELECT = { deletedAt: true, purgeAfter: true } as const;

export type ConversationObsolescence = { readonly deletedAt?: Date | null; readonly purgeAfter?: Date | null };

const sameInstant = (one: Date | null | undefined, other: Date): boolean => one != null && one.getTime() === other.getTime();

export const wasSilenced = (
  { lifetimeAnnouncedAt }: { readonly lifetimeAnnouncedAt?: Date | null },
  deletedAt: Date,
  conversation: ConversationObsolescence | null | undefined,
): boolean =>
  sameInstant(lifetimeAnnouncedAt, deletedAt)
  || (conversation?.purgeAfter != null && sameInstant(conversation.deletedAt, deletedAt));

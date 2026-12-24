import { MESSAGE_LIVENESS_SELECT, messageLivenessOf, type MessageLivenessRow } from '@meeshy/shared/utils/message-liveness';
import { contentStaysInMeeshy, MESSAGE_PROTECTION_SELECT, type MessageProtectionInput } from '@meeshy/shared/utils/message-protection';
import type { MessageEntry } from '../graph/state';
import type { MongoPersistence } from './mongo-persistence';

/**
 * La fenêtre de messages que l'assistant garde en mémoire, et ce qui a encore le
 * droit d'en sortir (#26374).
 *
 * Elle recopie des TEXTES : un message supprimé, expiré ou échu depuis y vivait
 * tant que la conversation vivait, et repartait à chaque passage vers le modèle.
 * La base est donc relue avant chaque usage, et c'est elle qui décide.
 *
 * Un message à vue unique, flouté ou éphémère n'y entre jamais (#26387) : ce que
 * l'assistant lit part chez le fournisseur du modèle.
 */

/** Les colonnes que la fenêtre relit : celles des deux lois, jamais une liste retapée. */
export const WINDOW_ROW_SELECT = { id: true, ...MESSAGE_LIVENESS_SELECT, ...MESSAGE_PROTECTION_SELECT } as const;

export type WindowRow = { readonly id: string } & MessageLivenessRow & MessageProtectionInput;

/** Lit l'état présent de messages nommés ; une ligne absente de la réponse ne prouve rien. */
export type WindowRowReader = (messageIds: readonly string[]) => Promise<readonly WindowRow[]>;

/** Les entrées qui peuvent encore se lire, chacune portant la fin de sa durée de vie si elle en a une. */
export function readableWindow(entries: readonly MessageEntry[], rows: readonly WindowRow[], now: Date): MessageEntry[] {
  const rowOf = new Map(rows.map((row) => [row.id, row]));
  return entries.flatMap((entry) => {
    const row = rowOf.get(entry.id);
    if (messageLivenessOf(row, now).liveness === 'gone' || (row && contentStaysInMeeshy(row))) return [];
    return [row?.lifetimeEndsAt ? { ...entry, lifetimeEndsAt: row.lifetimeEndsAt.getTime() } : entry];
  });
}

export const hasLifetime = (entry: MessageEntry): boolean => entry.lifetimeEndsAt !== undefined;

type StoredMessage = Awaited<ReturnType<MongoPersistence['getRecentMessages']>>[number];

/** Les derniers messages relus en base, du plus ancien au plus récent, tels que la fenêtre les garde. */
export const windowEntriesOf = (latestFirst: readonly StoredMessage[]): MessageEntry[] =>
  latestFirst.filter((message) => message.senderId !== null && !contentStaysInMeeshy(message)).map(windowEntryOf).reverse();

function windowEntryOf(message: StoredMessage): MessageEntry {
  return {
    id: message.id,
    senderId: message.senderId,
    senderName: message.sender?.displayName ?? message.sender?.user?.username ?? message.senderId,
    senderUsername: message.sender?.user?.username ?? message.senderId,
    content: message.content ?? '',
    timestamp: message.createdAt.getTime(),
    replyToId: message.replyToId ?? undefined,
    originalLanguage: message.originalLanguage ?? undefined,
    ...(message.lifetimeEndsAt ? { lifetimeEndsAt: message.lifetimeEndsAt.getTime() } : {}),
  };
}

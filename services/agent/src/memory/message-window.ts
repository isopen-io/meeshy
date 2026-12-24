import { MESSAGE_LIVENESS_SELECT, messageLivenessOf, type MessageLivenessRow } from '@meeshy/shared/utils/message-liveness';
import type { MessageEntry } from '../graph/state';
import type { MongoPersistence } from './mongo-persistence';

/**
 * La fenêtre de messages que l'assistant garde en mémoire, et ce qui a encore le
 * droit d'en sortir (#26374).
 *
 * Elle recopie des TEXTES : un message supprimé, expiré ou échu depuis y vivait
 * tant que la conversation vivait, et repartait à chaque passage vers le modèle.
 * La base est donc relue avant chaque usage, et c'est elle qui décide.
 */

/** Les colonnes que la fenêtre relit : celles de la loi, jamais une liste retapée. */
export const WINDOW_ROW_SELECT = { id: true, ...MESSAGE_LIVENESS_SELECT } as const;

export type WindowRow = { readonly id: string } & MessageLivenessRow;

/** Lit l'état présent de messages nommés ; une ligne absente de la réponse ne prouve rien. */
export type WindowRowReader = (messageIds: readonly string[]) => Promise<readonly WindowRow[]>;

/** Les entrées qui peuvent encore se lire, chacune portant la fin de sa durée de vie si elle en a une. */
export function readableWindow(entries: readonly MessageEntry[], rows: readonly WindowRow[], now: Date): MessageEntry[] {
  const rowOf = new Map(rows.map((row) => [row.id, row]));
  return entries.flatMap((entry) => {
    const row = rowOf.get(entry.id);
    if (messageLivenessOf(row, now).liveness === 'gone') return [];
    return [row?.lifetimeEndsAt ? { ...entry, lifetimeEndsAt: row.lifetimeEndsAt.getTime() } : entry];
  });
}

export const hasLifetime = (entry: MessageEntry): boolean => entry.lifetimeEndsAt !== undefined;

type StoredMessage = Awaited<ReturnType<MongoPersistence['getRecentMessages']>>[number];

/** Un message relu en base, tel que la fenêtre le garde. */
export function windowEntryOf(message: StoredMessage): MessageEntry {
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

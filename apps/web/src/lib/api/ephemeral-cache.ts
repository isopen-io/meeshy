import type { DehydratedState } from '@tanstack/react-query';

import { livingMessages } from '@/lib/view/ephemeral-gone';
import { lookupOf } from '@/lib/view/quote-cascade';

import type { MessagesInfiniteData } from './messages-pages';
import type { Message } from './types';

/**
 * **LE DISQUE NE GARDE PAS UN ÉPHÉMÈRE PARTI** (#8900) — le cache de requêtes
 * est persisté dans `localStorage` (`query-client.ts`) et restauré au
 * rechargement. Sans ce passage, un message échu y dormait EN CLAIR, et
 * revenait au rechargement suivant — hors ligne compris, où aucune relecture
 * du fil ne le chasse. La passerelle le ressert encore une heure
 * (`isEphemeralServableToReader`, la grâce de la directive #7451) : c'est au
 * client de le taire, et il le fait par la MÊME loi que le fil
 * (`livingMessages`), à l'écriture comme à la relecture.
 *
 * `isMine: false` sans perte : l'expéditeur n'a jamais de réception locale
 * (`resolveEphemeralDeadline` ne la pose que chez un destinataire), et sans
 * elle la règle ne lit que l'échéance SERVIE — exactement sa lecture pour
 * l'expéditeur.
 *
 * #10433 — une RÉPONSE quitte le disque avec ce qu'elle cite : les citations
 * se lisent dans TOUTES les pages du fil, une citation pouvant viser une page
 * plus ancienne.
 */

const isThreadKey = (key: readonly unknown[]): boolean =>
  key.length === 3 && key[0] === 'conversations' && key[2] === 'messages';

const isPagesData = (data: unknown): data is MessagesInfiniteData =>
  typeof data === 'object' && data !== null && Array.isArray((data as { pages?: unknown }).pages);

const notMine = (): boolean => false;
const nothing: ReadonlySet<string> = new Set();

function prunePages(data: MessagesInfiniteData, now: number): MessagesInfiniteData {
  const lookup = lookupOf(data.pages.flatMap((page) => (Array.isArray(page.messages) ? page.messages : [])));
  const kept = (messages: readonly Message[]): readonly Message[] =>
    livingMessages({ messages, isMine: notMine, now, destroyingIds: nothing, expiredIds: nothing, lookup });
  if (!data.pages.some((page) => Array.isArray(page.messages) && kept(page.messages) !== page.messages)) return data;
  return {
    ...data,
    pages: data.pages.map((page) => {
      if (!Array.isArray(page.messages)) return page;
      const messages = kept(page.messages);
      return messages === page.messages ? page : { ...page, messages };
    }),
  };
}

export function pruneGoneEphemerals(state: DehydratedState, now: number): DehydratedState {
  return {
    ...state,
    queries: state.queries.map((query) =>
      isThreadKey(query.queryKey) && isPagesData(query.state.data)
        ? { ...query, state: { ...query.state, data: prunePages(query.state.data, now) } }
        : query,
    ),
  };
}

type Preview = { readonly id: string; readonly mimeType: string };

/** L'aperçu local d'une pièce du Kernel se déclare tel, pour que nul cache ne le range en clair (#24421). */
export const MEMORY_ONLY_PREVIEW = { memoryOnly: true } as const;

/**
 * CE QU'UN CACHE RANGÉ SUR L'APPAREIL GARDE D'UNE PIÈCE DU KERNEL — qu'il y en a une, et son genre. Ni nom, ni poids, ni
 * dimensions, ni empreinte visuelle : la ligne de liste et la file d'envoi sont écrites avant même l'envoi.
 */
export const undetailedPreview = ({ id, mimeType }: Preview) => ({
  id, mimeType, messageId: '', fileName: '', originalName: '', fileSize: 0, fileUrl: '', uploadedBy: '', createdAt: '',
  isForwarded: false, isViewOnce: false, viewOnceCount: 0, isBlurred: false, viewedCount: 0, downloadedCount: 0, consumedCount: 0, isEncrypted: false,
});

/** Passe de sérialisation : elle atteint l'aperçu où qu'il soit (ligne de liste, détail, fil), et pour tout compte rangé. */
export const withoutMemoryOnlyDetail = (value: unknown): unknown =>
  typeof value === 'object' && value !== null && (value as { readonly memoryOnly?: unknown }).memoryOnly === true ? undetailedPreview(value as Preview) : value;

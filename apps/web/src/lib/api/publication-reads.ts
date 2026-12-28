import type { QueryClient } from '@tanstack/react-query';

import type { FeedPost } from './feed-pages';
import { liveSpanOf } from './return-rereads';
import { sessionStore } from './session';

/**
 * **CE QUE LE SERVEUR VIENT DE DIRE D'UNE PUBLICATION** (#26655) — la lecture de sa fiche, avec ce qui la garde vraie : la
 * connexion tenue sans coupure depuis elle, et le lecteur (compte, langues) à qui elle répondait. Notée AVANT la requête :
 * ce qui change pendant l'aller-retour la défait aussi.
 */
export const REOPENED_POST_MS = 5 * 60_000;

type Read = { readonly at: number; readonly span: object | undefined; readonly reader: string; readonly settled?: true };

const reads = new WeakMap<object, Read>();

const readerNow = (): string => {
  const { session } = sessionStore.getState();
  if (session.status === 'guest') return session.sessionToken;
  if (session.status !== 'authenticated') return '';
  const { id, systemLanguage, regionalLanguage, customDestinationLanguage } = session.user;
  return [id, systemLanguage, regionalLanguage, customDestinationLanguage].join();
};

type Marks = {
  readonly expiresAt?: unknown;
  readonly referenceAccess?: string | null;
  readonly copiesEphemeralSource?: boolean | null;
  readonly isViewOnce?: boolean | null;
  readonly isBlurred?: boolean | null;
  readonly isEncrypted?: boolean | null;
};

/** Protégé, à vue unique ou qui s'éteint : relu à chaque ouverture. */
const isGuarded = (carrier: object | null | undefined): boolean => {
  const marks: Marks = carrier ?? {};
  return (
    marks.expiresAt != null ||
    (marks.referenceAccess ?? 'none') !== 'none' ||
    [marks.copiesEphemeralSource, marks.isViewOnce, marks.isBlurred, marks.isEncrypted].includes(true)
  );
};

export async function readsPublication(queryClient: QueryClient, query: object, now: () => number, read: () => FeedPost | Promise<FeedPost>): Promise<FeedPost> {
  const started: Read = { at: now(), span: liveSpanOf(queryClient), reader: readerNow() };
  reads.set(query, started);
  const post = await read();
  if (reads.get(query) === started && ![post, post.repostOf, ...(post.media ?? [])].some(isGuarded)) reads.set(query, { ...started, settled: true });
  return post;
}

/** Un évènement a changé cette publication : la prochaine ouverture la relit. L'écran ouvert, lui, tient déjà l'évènement. */
export const forgetPublicationRead = (queryClient: QueryClient, queryKey: readonly unknown[]): void => {
  const query = queryClient.getQueryCache().find({ queryKey });
  if (query !== undefined) reads.delete(query);
};

/** Lue il y a moins de cinq minutes, sous la connexion et pour le lecteur d'à présent. */
export const reopenedPostStaleTime =
  (queryClient: QueryClient, now: () => number = Date.now) =>
  (query: object): number => {
    const read = reads.get(query);
    const holds = read?.settled === true && read.span !== undefined && read.span === liveSpanOf(queryClient) && read.reader === readerNow() && now() - read.at < REOPENED_POST_MS;
    return holds ? Number.POSITIVE_INFINITY : 0;
  };

import type { QueryClient } from '@tanstack/react-query';

import { httpTransport } from '@/lib/api/client';
import { loadPersonIdentities } from '@/lib/api/person-identities';
import type { SocketClient } from '@/lib/net/socket';

import { bindInterlocutorRevalidation, createInterlocutorRevalidation } from './interlocutor-revalidation';
import { knownPeople } from './known-people-instance';
import type { KnownPersonEntry } from './known-people-store';

/** Le câblage de l'application (#23311) : le cache de personnes de l'onglet, le transport de la session. */
export type WebInterlocutorRevalidationParams = {
  readonly socket: SocketClient;
  readonly queryClient: QueryClient;
  readonly viewerId: () => string;
  readonly repaint: (entry: KnownPersonEntry) => void;
};

export function bindWebInterlocutorRevalidation(params: WebInterlocutorRevalidationParams): () => void {
  const revalidation = createInterlocutorRevalidation({
    store: knownPeople,
    load: (ids) => loadPersonIdentities(httpTransport, ids),
    queryClient: params.queryClient,
    viewerId: params.viewerId,
    repaint: params.repaint,
  });
  return bindInterlocutorRevalidation({ socket: params.socket, revalidation });
}

import type { QueryClient } from '@tanstack/react-query';
import type { StoreApi } from 'zustand/vanilla';

import type { EndToEndRegimeState } from '@/lib/end-to-end-regime-ledger';

import { bindDeliveredPieces } from '@/lib/media/delivered-pieces';
import { bindKnownPeople } from '@/lib/people/known-people-binding';
import { knownPeople, knownPeopleRestoring } from '@/lib/people/known-people-instance';
import { idbKnownPeopleRecords } from '@/lib/people/known-people-records';

import { watchEndToEndConversations } from './end-to-end-cache-watch';
import { installLiveCacheJournal } from './live-cache-journal';
import { sessionStore } from './session';

/**
 * **LES CROCHETS DU CACHE DE L'APPLICATION, POSÉS AVEC LUI ET HORS DE LA
 * PREMIÈRE PEINTURE** — la surveillance du bout en bout (#12949, #12986) et le
 * journal des écritures vives (#18914), et l'oubli de ce que Meeshy a livré à
 * un compte quand on en change (#25951).
 *
 * `query-client.ts` les demande dans UN seul petit morceau, juste après avoir
 * créé le client : chaque `import()` écrit dans le socle se paie avant le
 * premier pixel (`budgets.json` › `first_paint.kb`, au plafond). Le journal se
 * pose avant toute requête de la liste, d'une fiche ou d'un fil : elles naissent
 * dans des modules chargés à la demande (`conversations.ts`, `messages.ts`),
 * après cette demande.
 */
export function installAppCacheHooks(queryClient: QueryClient, ledger: StoreApi<EndToEndRegimeState>): void {
  installLiveCacheJournal(queryClient);
  watchEndToEndConversations(queryClient, ledger);
  bindDeliveredPieces();
  bindKnownPeople({
    store: knownPeople,
    records: idbKnownPeopleRecords(),
    accounts: {
      current: () => {
        const session = sessionStore.getState().session;
        return session.status === 'authenticated' ? session.user.id : null;
      },
      subscribe: (listener) => sessionStore.subscribe(listener),
    },
    queryClient,
    onRestoring: knownPeopleRestoring,
  });
}

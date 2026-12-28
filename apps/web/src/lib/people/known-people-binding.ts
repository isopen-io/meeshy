import type { QueryClient } from '@tanstack/react-query';

import { observedPeople } from './identity-refs';
import type { KnownPeopleRecords } from './known-people-records';
import type { KnownPeopleStore } from './known-people-store';

/**
 * **LE CACHE DE PERSONNES BRANCHÉ À L'APPLICATION** (#23240) — l'équivalent
 * web de l'alimentation de `KnownPeopleCache` par le `CacheCoordinator` iOS :
 *
 * - **UN endroit l'alimente** : toute réponse que le cache de requêtes reçoit
 *   (`queryCache`, évènement de succès) est lue par `observedPeople`, aux
 *   positions où la passerelle verse une personne (`person-positions.ts`) :
 *   aucun écran n'a à le faire. Les écritures locales (`setQueryData`) ne l'alimentent pas :
 *   elles réécrivent d'anciennes données. La lecture est REPORTÉE hors de la
 *   réponse (un minuteur, les réponses regroupées).
 * - **Persisté par compte**, relu à l'ouverture et à chaque changement de compte
 *   (ce qui a été vu depuis garde la main) ; l'écriture est regroupée.
 * - **Vidé quand le compte part** : la mémoire au changement d'identité, la base
 *   à la déconnexion (`forgetAccountCaches`).
 */
export type AccountSource = {
  readonly current: () => string | null;
  readonly subscribe: (listener: () => void) => () => void;
};

export type KnownPeopleBinding = {
  readonly store: KnownPeopleStore;
  readonly records: KnownPeopleRecords;
  readonly accounts: AccountSource;
  readonly queryClient: QueryClient;
  readonly saveDelayMs?: number;
  /** Reçoit chaque relecture de l'appareil : une page réduite l'attend avant de demander des personnes déjà gardées. */
  readonly onRestoring?: (done: Promise<void>) => void;
};

const SAVE_DELAY_MS = 1_000;

export function bindKnownPeople(binding: KnownPeopleBinding): () => void {
  const { store, records, accounts, queryClient } = binding;
  const saveDelay = binding.saveDelayMs ?? SAVE_DELAY_MS;
  let account = accounts.current();
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let harvestTimer: ReturnType<typeof setTimeout> | undefined;
  let received: unknown[] = [];

  const save = (owner: string): void => {
    void records.save(owner, store.entries());
  };

  const restore = (owner: string): void => {
    const done = records.load(owner).then((entries) => {
      if (accounts.current() === owner) store.restore(entries);
    });
    binding.onRestoring?.(done);
  };

  const unsubscribeStore = store.subscribe(() => {
    if (account === null || saveTimer !== undefined) return;
    const owner = account;
    saveTimer = setTimeout(() => {
      saveTimer = undefined;
      if (account === owner) save(owner);
    }, saveDelay);
  });

  const unsubscribeAccounts = accounts.subscribe(() => {
    const arriving = accounts.current();
    if (arriving === account) return;
    const leaving = account;
    if (saveTimer !== undefined) {
      clearTimeout(saveTimer);
      saveTimer = undefined;
      if (leaving !== null) save(leaving);
    }
    account = arriving;
    received = [];
    store.clear();
    if (arriving !== null) restore(arriving);
  });

  const unsubscribeQueries = queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || event.action.type !== 'success' || account === null) return;
    if (event.action.manual === true) return;
    received.push(event.action.data);
    if (harvestTimer !== undefined) return;
    harvestTimer = setTimeout(() => {
      harvestTimer = undefined;
      const batch = received;
      received = [];
      store.remember(batch.flatMap((data) => observedPeople(data)));
    }, 0);
  });

  if (account !== null) restore(account);
  else binding.onRestoring?.(Promise.resolve());

  return () => {
    unsubscribeStore();
    unsubscribeAccounts();
    unsubscribeQueries();
    if (saveTimer !== undefined) clearTimeout(saveTimer);
    if (harvestTimer !== undefined) clearTimeout(harvestTimer);
  };
}

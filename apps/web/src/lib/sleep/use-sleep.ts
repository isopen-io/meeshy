import { useQuery, type QueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import type { SleepState } from '@meeshy/shared/types/sleep';

import { appQueryClient } from '@/lib/api/query-client';
import { useSleepCatalog } from '@/lib/i18n-sleep-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

import { SLEEP_STATES_QUERY_KEY, servedSleepState, sleepStatesOf, type SleepStates } from './sleep-live';
import { sleepHeadline } from './sleep-view';

/**
 * **LE SOMMEIL D'UNE PERSONNE, PRÊT À PEINDRE** (#18740, TEL-04) — l'en-tête d'un direct, la fiche et le profil
 * OBSERVENT le cache (`enabled: false` : jamais une requête de leur fait, jamais un spinner). Une horloge à la minute
 * retire l'état dont `expiresAt` passe pendant qu'il est à l'écran. Le catalogue ne se charge que si un état est servi.
 */

/** L'horloge qui fait tomber un état expiré : une minute suffit. */
export function useSleepClock(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return Math.max(now, Date.now());
}

export function useSleepState(userId: string | undefined, now: number, client: QueryClient = appQueryClient): SleepState | null {
  const { data } = useQuery(
    {
      queryKey: SLEEP_STATES_QUERY_KEY,
      queryFn: (): SleepStates => sleepStatesOf(client, Date.now()),
      enabled: false,
      select: (states: SleepStates) => servedSleepState(states, userId, now),
    },
    client,
  );
  return data ?? null;
}

/** « Dort depuis 23:40 », pour la ligne d'en-tête d'un direct ; absente sans état servi, ou passé son échéance. */
export function useSleepHeadline(userId: string | undefined, language: InterfaceLanguage, client: QueryClient = appQueryClient): { readonly text: string; readonly awake: boolean } | undefined {
  const state = useSleepState(userId, useSleepClock(), client);
  const ready = useSleepCatalog(language, state !== null);
  return state === null || !ready ? undefined : { text: sleepHeadline(state, language), awake: state.state === 'awake' };
}

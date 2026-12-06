import { useQuery, type QueryClient } from '@tanstack/react-query';

import type { CallAvailabilityState } from '@meeshy/shared/types/call-availability';

import { appQueryClient } from '@/lib/api/query-client';
import { useCallAvailabilityCatalog } from '@/lib/i18n-call-availability-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { useMinuteClock } from '@/lib/phone-call/use-phone-call';

import { CALL_AVAILABILITY_STATES_QUERY_KEY, callAvailabilityStatesOf, servedCallAvailabilityState, type CallAvailabilityStates } from './call-availability-live';
import { callAvailabilityHeadline } from './call-availability-view';

/**
 * **« DISPO POUR UN APPEL », PRÊT À PEINDRE** (#18743, TEL-07) — l'en-tête d'un direct, la fiche et le profil OBSERVENT
 * le cache (`enabled: false` : jamais une requête de leur fait, jamais un spinner). L'horloge à la minute retire l'état
 * dont la fin passe pendant qu'il est à l'écran. Le catalogue ne se charge que si un état est servi.
 */

export function useCallAvailabilityClock(): number {
  return Math.max(useMinuteClock(), Date.now());
}

export function useCallAvailabilityState(userId: string | undefined, now: number, client: QueryClient = appQueryClient): CallAvailabilityState | null {
  const { data } = useQuery(
    {
      queryKey: CALL_AVAILABILITY_STATES_QUERY_KEY,
      queryFn: (): CallAvailabilityStates => callAvailabilityStatesOf(client, Date.now()),
      enabled: false,
      select: (states: CallAvailabilityStates) => servedCallAvailabilityState(states, userId, now),
    },
    client,
  );
  return data ?? null;
}

/** « Dispo pour un appel jusqu'à 18:30 », pour la ligne d'en-tête d'un direct ; absente sans état servi. */
export function useCallAvailabilityHeadline(userId: string | undefined, language: InterfaceLanguage, client: QueryClient = appQueryClient): string | undefined {
  const now = useCallAvailabilityClock();
  const state = useCallAvailabilityState(userId, now, client);
  const ready = useCallAvailabilityCatalog(language, state !== null);
  return state === null || !ready ? undefined : callAvailabilityHeadline(state, language);
}

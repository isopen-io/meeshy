import { useQuery, type QueryClient } from '@tanstack/react-query';

import type { MotionMode, MotionState } from '@meeshy/shared/types/motion';

import { appQueryClient } from '@/lib/api/query-client';
import { useMotionCatalog } from '@/lib/i18n-motion-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { useMinuteClock } from '@/lib/phone-call/use-phone-call';

import { MOTION_STATES_QUERY_KEY, motionStatesOf, servedMotionState, type MotionStates } from './motion-states';
import { motionHeadline } from './motion-view';

/**
 * **LE MODE DE DÉPLACEMENT D'UNE PERSONNE, PRÊT À PEINDRE** (#18742, TEL-06) — l'en-tête d'un direct, la fiche et le
 * profil OBSERVENT le cache (`enabled: false` : jamais une requête de leur fait, jamais un spinner). L'horloge à la
 * minute d'« en appel » fait avancer « depuis 12 min » et retire l'état dont `expiresAt` passe pendant qu'il est à
 * l'écran. Le catalogue ne se charge que si un état est servi.
 */

export function useMotionState(userId: string | undefined, now: number, client: QueryClient = appQueryClient): MotionState | null {
  const { data } = useQuery(
    {
      queryKey: MOTION_STATES_QUERY_KEY,
      queryFn: (): MotionStates => motionStatesOf(client, Date.now()),
      enabled: false,
      select: (states: MotionStates) => servedMotionState(states, userId, now),
    },
    client,
  );
  return data ?? null;
}

/** « À pied depuis 10 min », pour l'en-tête d'un direct, la fiche et le profil ; absente sans état servi, ou passé son échéance. */
export function useMotionHeadline(userId: string | undefined, language: InterfaceLanguage, client: QueryClient = appQueryClient): { readonly text: string; readonly mode: MotionMode } | undefined {
  const now = Math.max(useMinuteClock(), Date.now());
  const state = useMotionState(userId, now, client);
  const ready = useMotionCatalog(language, state !== null);
  return state === null || !ready ? undefined : { text: motionHeadline(state, language, { now }), mode: state.mode };
}

import { useQuery, type QueryClient } from '@tanstack/react-query';

import type { ActivityState } from '@meeshy/shared/types/activity';

import { appQueryClient } from '@/lib/api/query-client';
import { useStepsCatalog } from '@/lib/i18n-steps-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { useMinuteClock } from '@/lib/phone-call/use-phone-call';

import { STEPS_STATES_QUERY_KEY, servedStepsState, stepsStatesOf, type StepsStates } from './steps-live';
import { isStepsStateShown, stepsSpoken, stepsText } from './steps-view';

/**
 * **MES SANGS ET LEURS PAS DU JOUR, PRÊTS À PEINDRE** (#18750, SAN-04) — l'en-tête d'un direct, la fiche et le profil
 * OBSERVENT le cache (`enabled: false` : jamais une requête de leur fait, jamais un spinner). L'horloge à la minute
 * retire l'état dont le jour finit chez l'émetteur pendant qu'il est à l'écran. Le catalogue ne se charge que si un
 * état est servi.
 */

export function useStepsState(userId: string | undefined, now: number, client: QueryClient = appQueryClient): ActivityState | null {
  const { data } = useQuery(
    {
      queryKey: STEPS_STATES_QUERY_KEY,
      queryFn: (): StepsStates => stepsStatesOf(client, Date.now()),
      enabled: false,
      select: (states: StepsStates) => {
        const state = servedStepsState(states, userId, now);
        return state !== null && isStepsStateShown(state, now) ? state : null;
      },
    },
    client,
  );
  return data ?? null;
}

export type StepsHeadline = { readonly text: string; readonly spoken: string };

/** « 6 400 pas · 4,2 km aujourd'hui » et sa forme lue ; absente sans état servi, expiré ou d'un jour fini. */
export function useStepsHeadline(userId: string | undefined, name: string, language: InterfaceLanguage, client: QueryClient = appQueryClient): StepsHeadline | undefined {
  const now = Math.max(useMinuteClock(), Date.now());
  const state = useStepsState(userId, now, client);
  const ready = useStepsCatalog(language, state !== null);
  if (state === null || !ready) return undefined;
  return { text: stepsText(state, language), spoken: stepsSpoken(name, state, language) };
}

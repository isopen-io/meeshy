import { useQuery, type QueryClient } from '@tanstack/react-query';

import type { UnwellState } from '@meeshy/shared/types/unwell';

import { appQueryClient } from '@/lib/api/query-client';
import { useUnwellCatalog } from '@/lib/i18n-unwell-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { useMinuteClock } from '@/lib/phone-call/use-phone-call';

import { UNWELL_MINE_QUERY_KEY, UNWELL_STATES_QUERY_KEY, servedUnwellState, unwellStatesOf, type UnwellStates } from './unwell-live';
import { liveMine, unwellHeadline, type MyUnwell } from './unwell-view';

/**
 * **« JE NE ME SENS PAS BIEN », PRÊT À PEINDRE** (#18749, SAN-02) — l'en-tête d'un direct, la fiche et le profil
 * OBSERVENT le cache (`enabled: false` : jamais une requête de leur fait, jamais un spinner). L'horloge à la minute
 * retire l'état dont `expiresAt` passe pendant qu'il est à l'écran. Le catalogue ne se charge que si un état est servi.
 */

/** L'instant présent, avancé chaque minute : de quoi faire tomber un état expiré à l'écran. */
export function useUnwellClock(): number {
  return Math.max(useMinuteClock(), Date.now());
}

export function useUnwellState(userId: string | undefined, now: number, client: QueryClient = appQueryClient): UnwellState | null {
  const { data } = useQuery(
    {
      queryKey: UNWELL_STATES_QUERY_KEY,
      queryFn: (): UnwellStates => unwellStatesOf(client, Date.now()),
      enabled: false,
      select: (states: UnwellStates) => servedUnwellState(states, userId, now),
    },
    client,
  );
  return data ?? null;
}

/** Mon propre signal, tant qu'il vit : seul mon geste l'écrit, jamais un événement d'un autre. */
export function useMyUnwell(now: number, client: QueryClient = appQueryClient): MyUnwell | null {
  const { data } = useQuery({ queryKey: UNWELL_MINE_QUERY_KEY, queryFn: (): MyUnwell | null => client.getQueryData<MyUnwell | null>(UNWELL_MINE_QUERY_KEY) ?? null, enabled: false }, client);
  return liveMine(data, now);
}

/** « Ne se sent pas bien depuis 14:10 », pour la ligne d'en-tête d'un direct ; absente sans état servi. */
export function useUnwellHeadline(userId: string | undefined, language: InterfaceLanguage, client: QueryClient = appQueryClient): string | undefined {
  const now = useUnwellClock();
  const state = useUnwellState(userId, now, client);
  const ready = useUnwellCatalog(language, state !== null);
  return state === null || !ready ? undefined : unwellHeadline(state, language, { now });
}

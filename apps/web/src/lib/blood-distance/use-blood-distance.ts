import { useQuery, type QueryClient } from '@tanstack/react-query';

import type { BloodDistanceState } from '@meeshy/shared/types/blood-distance';

import { appQueryClient } from '@/lib/api/query-client';
import { useDistanceCatalog } from '@/lib/i18n-distance-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { useMinuteClock } from '@/lib/phone-call/use-phone-call';

import { BLOOD_DISTANCE_QUERY_KEY, bloodDistancesOf, servedBloodDistance, type BloodDistances } from './distance-states';
import { bloodDistanceSpoken, bloodDistanceText, distanceFigure } from './distance-view';

/**
 * **LA DISTANCE D'UN SANG, PRÊTE À PEINDRE** (#18752, PRX-01) — l'en-tête d'un direct, la fiche et le profil OBSERVENT
 * le cache (`enabled: false` : jamais une requête de leur fait, jamais un spinner). L'horloge à la minute retire
 * l'état dont `expiresAt` passe pendant qu'il est à l'écran. Le catalogue ne se charge que si un état est servi.
 */

export function useBloodDistanceState(userId: string | undefined, now: number, client: QueryClient = appQueryClient): BloodDistanceState | null {
  const { data } = useQuery(
    {
      queryKey: BLOOD_DISTANCE_QUERY_KEY,
      queryFn: (): BloodDistances => bloodDistancesOf(client, Date.now()),
      enabled: false,
      select: (states: BloodDistances) => servedBloodDistance(states, userId, now),
    },
    client,
  );
  return data ?? null;
}

export type BloodDistanceHeadline = {
  readonly text: string;
  /** Le chiffre seul (« 3,2 km »), pour qui l'écrit derrière un glyphe ; `null` pour « tout près ». */
  readonly figure: string | null;
  readonly spoken: string;
  readonly bucket: BloodDistanceState['distance']['bucket'];
};

/** « à 3,2 km » et sa forme lue « Awa est à 3,2 kilomètres » ; absente sans état servi, ou passé son échéance. */
export function useBloodDistanceHeadline(userId: string | undefined, name: string, language: InterfaceLanguage, client: QueryClient = appQueryClient): BloodDistanceHeadline | undefined {
  const now = Math.max(useMinuteClock(), Date.now());
  const state = useBloodDistanceState(userId, now, client);
  const ready = useDistanceCatalog(language, state !== null);
  if (state === null || !ready) return undefined;
  return { text: bloodDistanceText(state.distance, language), figure: distanceFigure(state.distance, language, 'short'), spoken: bloodDistanceSpoken(name, state.distance, language), bucket: state.distance.bucket };
}

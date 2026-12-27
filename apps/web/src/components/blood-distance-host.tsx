import { useEffect } from 'react';
import type { QueryClient } from '@tanstack/react-query';

import type { BloodDistanceState } from '@meeshy/shared/types/blood-distance';

import { loadBloodDistanceSnapshot } from '@/lib/api/blood-distance';
import { apiDeps } from '@/lib/api/deps';
import type { ApiResult } from '@/lib/api/http';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore } from '@/lib/api/session';
import { resolveViewer } from '@/lib/api/viewer';
import type { WatchRealtime } from '@/lib/api/watch-realtime';
import { bindBloodDistanceLive } from '@/lib/blood-distance/distance-live';
import { relationStates } from '@/lib/relations/relation-states';

/**
 * **LA DISTANCE DE MES SANGS, REÇUE SUR CET ONGLET** (#18752, PRX-01) — même forme que l'hôte du mode de déplacement
 * (`motion-host.tsx`) : il s'accroche à la socket vivante (et à chacune des suivantes) pour `blood-distance:updated`
 * et `blood-distance:cleared`, et rattrape à chaque accroche. Il ne peint rien : l'en-tête, la fiche et le profil
 * lisent le cache. Aucune annonce, aucune notification : une distance n'est pas un événement.
 */

const viewerIdOf = (): string | null => resolveViewer({ source: apiDeps.source, session: sessionStore.getState().session }).id ?? null;

const snapshotOf = (): Promise<ApiResult<readonly BloodDistanceState[]>> => loadBloodDistanceSnapshot(relationStates.deps);
const watchStates = relationStates.watch('distances');

export function BloodDistanceHost({
  client = appQueryClient,
  watch = watchStates,
  snapshot = snapshotOf,
}: {
  readonly client?: QueryClient;
  readonly watch?: WatchRealtime;
  readonly snapshot?: () => Promise<ApiResult<readonly BloodDistanceState[]>>;
}) {
  useEffect(() => watch((socket) => bindBloodDistanceLive({ socket, client, viewerId: viewerIdOf, snapshot })), [watch, client, snapshot]);
  return null;
}

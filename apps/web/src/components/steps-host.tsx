import { useEffect } from 'react';
import type { QueryClient } from '@tanstack/react-query';

import type { ActivityState } from '@meeshy/shared/types/activity';

import { apiDeps } from '@/lib/api/deps';
import type { ApiResult } from '@/lib/api/http';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore } from '@/lib/api/session';
import { loadStepsSnapshot } from '@/lib/api/steps';
import { resolveViewer } from '@/lib/api/viewer';
import type { WatchRealtime } from '@/lib/api/watch-realtime';
import { relationStates } from '@/lib/relations/relation-states';
import { bindStepsLive } from '@/lib/steps/steps-live';

/**
 * **LES PAS DU JOUR DE MES SANGS, REÇUS SUR CET ONGLET** (#18750, SAN-04) — même forme que l'hôte de « je ne me sens pas
 * bien » (`unwell-host.tsx`), SANS annonce : il s'accroche à la socket vivante (et à chacune des suivantes) pour
 * `activity:updated` et `activity:cleared` et rattrape à chaque accroche. Il ne peint rien : l'en-tête, la fiche et le
 * profil lisent le cache. Ni pastille, ni notification locale, ni push.
 */

const viewerIdOf = (): string | null => resolveViewer({ source: apiDeps.source, session: sessionStore.getState().session }).id ?? null;

const snapshotOf = (): Promise<ApiResult<readonly ActivityState[]>> => loadStepsSnapshot(relationStates.deps);
const watchStates = relationStates.watch('activity');

export function StepsHost({
  client = appQueryClient,
  watch = watchStates,
  snapshot = snapshotOf,
}: {
  readonly client?: QueryClient;
  readonly watch?: WatchRealtime;
  readonly snapshot?: () => Promise<ApiResult<readonly ActivityState[]>>;
}) {
  useEffect(() => watch((socket) => bindStepsLive({ socket, client, viewerId: viewerIdOf, snapshot })), [watch, client, snapshot]);
  return null;
}

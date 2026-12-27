import { useEffect } from 'react';
import type { QueryClient } from '@tanstack/react-query';

import type { MotionState } from '@meeshy/shared/types/motion';

import { apiDeps } from '@/lib/api/deps';
import type { ApiResult } from '@/lib/api/http';
import { loadMotionSnapshot } from '@/lib/api/motion';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore } from '@/lib/api/session';
import { resolveViewer } from '@/lib/api/viewer';
import type { WatchRealtime } from '@/lib/api/watch-realtime';
import { bindMotionLive } from '@/lib/motion/motion-live';
import { relationStates } from '@/lib/relations/relation-states';

/**
 * **LE MODE DE DÉPLACEMENT DE MES SANGS, REÇU SUR CET ONGLET** (#18742, TEL-06) — même forme que l'hôte du sommeil
 * (`sleep-host.tsx`) : il s'accroche à la socket vivante (et à chacune des suivantes) pour `motion:updated` et
 * `motion:cleared`, et rattrape à chaque accroche. Il ne peint rien : l'en-tête, la fiche, le profil et
 * l'avertissement d'appel lisent le cache.
 *
 * Le web ne RAPPORTE rien : aucune API de navigateur ne classe la marche, le vélo ou la voiture de façon fiable. Aucune
 * annonce, aucune notification : changer de mode n'est pas un événement.
 */

const viewerIdOf = (): string | null => resolveViewer({ source: apiDeps.source, session: sessionStore.getState().session }).id ?? null;

const snapshotOf = (): Promise<ApiResult<readonly MotionState[]>> => loadMotionSnapshot(relationStates.deps);
const watchStates = relationStates.watch('motion');

export function MotionHost({
  client = appQueryClient,
  watch = watchStates,
  snapshot = snapshotOf,
}: {
  readonly client?: QueryClient;
  readonly watch?: WatchRealtime;
  readonly snapshot?: () => Promise<ApiResult<readonly MotionState[]>>;
}) {
  useEffect(() => watch((socket) => bindMotionLive({ socket, client, viewerId: viewerIdOf, snapshot })), [watch, client, snapshot]);
  return null;
}

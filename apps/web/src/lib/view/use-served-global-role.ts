import { useQuery } from '@tanstack/react-query';
import { useStore } from 'zustand/react';

import type { ADMIN_PERMISSIONS_QUERY_KEY } from '@/lib/api/admin';
import { apiDeps } from '@/lib/api/deps';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore } from '@/lib/api/session';

import type { AdminAccessOptions } from './use-admin-access';

const ADMIN_IDENTITY_KEY = ['admin', 'permissions'] as const satisfies typeof ADMIN_PERMISSIONS_QUERY_KEY;

/**
 * **LE RÔLE DE PLATEFORME DU LECTEUR, TEL QUE SERVI** (#10102) — la même lecture
 * que le barreau et `useAdministrationRank` (même clé, même fraîcheur : déjà en
 * mémoire dès que le menu flottant l'a faite), rendue brute pour une loi qui
 * juge un RANG plutôt qu'une permission (`mayOpenWorldParticipantCard`).
 * `null` sans session ouverte, en vol, sur un refus ou une panne : le rôle
 * n'est jamais deviné, et l'absence n'ouvre rien.
 *
 * SEUL DANS SON MODULE (#25632) : la visionneuse de stories ne demande qu'un
 * rôle, et ne charge pas pour lui les sections ni les adresses de
 * l'administration. Le port ne vient qu'avec la lecture.
 */
export function useServedGlobalRole(options: AdminAccessOptions = {}): string | null {
  const deps = options.deps ?? apiDeps;
  const authenticated = useStore(options.session ?? sessionStore, (state) => state.session.status === 'authenticated');
  const identity = useQuery(
    {
      queryKey: ADMIN_IDENTITY_KEY,
      queryFn: async (context) => (await import('@/lib/api/admin')).adminIdentityQueryOptions(deps).queryFn(context),
      staleTime: 5 * 60 * 1000,
      retry: false,
      enabled: authenticated && deps.source === 'gateway',
    },
    options.client ?? appQueryClient,
  );
  return authenticated ? (identity.data?.role ?? null) : null;
}

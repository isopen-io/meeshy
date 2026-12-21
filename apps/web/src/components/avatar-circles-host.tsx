import { useEffect } from 'react';
import type { QueryClient } from '@tanstack/react-query';

import { apiDeps } from '@/lib/api/deps';
import { appQueryClient } from '@/lib/api/query-client';
import { relationLinksQueryOptions, type RelationDeps } from '@/lib/api/relations';

/**
 * **LES CERCLES DES AVATARS, CHARGÉS AU DÉMARRAGE** (spec 2026-12-06 § 3) — la pastille de cercle (`useAvatarCircle`)
 * OBSERVE le cache de « Mes cercles » sans jamais rien demander. Sans cet hôte, elle n'apparaissait qu'après une
 * visite de l'écran. Il relit `GET /relations` UNE fois au démarrage d'un compte connecté, par la même fabrique et
 * sous la même clé que l'écran ; un cache persisté encore frais ne coûte aucune requête, et le cache restauré peint
 * les pastilles avant tout réseau.
 */
export function AvatarCirclesHost({ client = appQueryClient, deps = apiDeps }: { readonly client?: QueryClient; readonly deps?: RelationDeps }) {
  useEffect(() => {
    void client.prefetchQuery(relationLinksQueryOptions(deps));
  }, [client, deps]);
  return null;
}

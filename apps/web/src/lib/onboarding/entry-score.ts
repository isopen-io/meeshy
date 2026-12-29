import type { QueryClient } from '@tanstack/react-query';

import type { DataSource } from '@/lib/api/config';
import { ambientEngagementQueryOptions } from '@/lib/api/engagement';
import type { HttpTransport } from '@/lib/api/http';
import { sincePageOpened } from '@/lib/api/page-age';

/**
 * **LE SCORE À L'ENTRÉE DU PARCOURS** (#26652) — celui que la barre du joueur vient de lire : même requête, même cache.
 * Une copie gardée d'un lancement précédent est relue ; illisible, `null` et le parcours se passe de chiffre.
 */
export async function readEntryScore({
  client,
  deps,
  openedAt,
}: {
  readonly client: QueryClient;
  readonly deps: { readonly source: DataSource; readonly transport: HttpTransport };
  readonly openedAt?: number;
}): Promise<number | null> {
  if (deps.source === 'fixtures') return null;
  try {
    return (await client.fetchQuery({ ...ambientEngagementQueryOptions(deps), staleTime: sincePageOpened(openedAt), retry: false })).level.value;
  } catch {
    return null;
  }
}

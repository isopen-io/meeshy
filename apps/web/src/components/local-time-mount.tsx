import { chunkView } from '@/lib/view/retryable-chunk';

import { OptionalChunk } from './optional-chunk';

/**
 * L'HÔTE DE L'HEURE LOCALE, ARMÉ DANS LE CHROME DIFFÉRÉ (#18739) — sur toutes les routes d'un compte connecté, en un
 * chunk à lui, comme « en appel » : la première peinture n'en paie rien.
 */
const Host = chunkView(() => import('./local-time-host').then((m) => ({ default: m.LocalTimeHost })));

export function LocalTimeMount({ signedIn }: { readonly signedIn: boolean }) {
  if (!signedIn) return null;
  return (
    <OptionalChunk>
      <Host />
    </OptionalChunk>
  );
}

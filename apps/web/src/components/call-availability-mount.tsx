import { chunkView } from '@/lib/view/retryable-chunk';

import { OptionalChunk } from './optional-chunk';

/**
 * L'HÔTE DE « DISPO POUR UN APPEL » REÇU, ARMÉ DANS LE CHROME DIFFÉRÉ (#18743) — sur toutes les routes d'un compte
 * connecté, en un chunk à lui, comme « je ne me sens pas bien » : la première peinture n'en paie rien.
 */
const Host = chunkView(() => import('./call-availability-host').then((m) => ({ default: m.CallAvailabilityHost })));

export function CallAvailabilityMount({ signedIn }: { readonly signedIn: boolean }) {
  if (!signedIn) return null;
  return (
    <OptionalChunk>
      <Host />
    </OptionalChunk>
  );
}

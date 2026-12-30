import { chunkView } from '@/lib/view/retryable-chunk';

import { OptionalChunk } from './optional-chunk';

/**
 * L'HÔTE DE « JE NE ME SENS PAS BIEN » REÇU, ARMÉ DANS LE CHROME DIFFÉRÉ (#18749) — sur toutes les routes d'un compte
 * connecté, en un chunk à lui, comme la chute et le sommeil : la première peinture n'en paie rien.
 */
const Host = chunkView(() => import('./unwell-host').then((m) => ({ default: m.UnwellHost })));

export function UnwellMount({ signedIn }: { readonly signedIn: boolean }) {
  if (!signedIn) return null;
  return (
    <OptionalChunk>
      <Host />
    </OptionalChunk>
  );
}

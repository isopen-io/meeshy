import { chunkView } from '@/lib/view/retryable-chunk';

import { OptionalChunk } from './optional-chunk';

/**
 * L'HÔTE DE LA DISTANCE DE MES SANGS, ARMÉ DANS LE CHROME DIFFÉRÉ (#18752) — sur toutes les routes d'un compte
 * connecté, en un chunk à lui, comme le mode de déplacement : la première peinture n'en paie rien.
 */
const Host = chunkView(() => import('./blood-distance-host').then((m) => ({ default: m.BloodDistanceHost })));

export function BloodDistanceMount({ signedIn }: { readonly signedIn: boolean }) {
  if (!signedIn) return null;
  return (
    <OptionalChunk>
      <Host />
    </OptionalChunk>
  );
}

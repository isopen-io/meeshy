import { chunkView } from '@/lib/view/retryable-chunk';

import { OptionalChunk } from './optional-chunk';

/**
 * L'HÔTE DU MODE DE DÉPLACEMENT REÇU, ARMÉ DANS LE CHROME DIFFÉRÉ (#18742) — sur toutes les routes d'un compte
 * connecté, en un chunk à lui, comme le sommeil : la première peinture n'en paie rien.
 */
const Host = chunkView(() => import('./motion-host').then((m) => ({ default: m.MotionHost })));

export function MotionMount({ signedIn }: { readonly signedIn: boolean }) {
  if (!signedIn) return null;
  return (
    <OptionalChunk>
      <Host />
    </OptionalChunk>
  );
}

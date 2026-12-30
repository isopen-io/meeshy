import { chunkView } from '@/lib/view/retryable-chunk';

import { OptionalChunk } from './optional-chunk';

/**
 * L'HÔTE DES PAS DU JOUR REÇUS, ARMÉ DANS LE CHROME DIFFÉRÉ (#18750) — sur toutes les routes d'un compte connecté, en
 * un chunk à lui, comme le malaise et le sommeil : la première peinture n'en paie rien.
 */
const Host = chunkView(() => import('./steps-host').then((m) => ({ default: m.StepsHost })));

export function StepsMount({ signedIn }: { readonly signedIn: boolean }) {
  if (!signedIn) return null;
  return (
    <OptionalChunk>
      <Host />
    </OptionalChunk>
  );
}

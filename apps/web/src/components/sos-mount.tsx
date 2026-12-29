import { chunkView } from '@/lib/view/retryable-chunk';

import { OptionalChunk } from './optional-chunk';

/**
 * L'HÔTE DU SOS REÇU, ARMÉ DANS LE CHROME DIFFÉRÉ (#14148, #21115) — sur toutes les routes d'un compte connecté, en
 * un chunk à lui, comme la chute détectée : la première peinture n'en paie rien.
 */
const Host = chunkView(() => import('./sos-host').then((m) => ({ default: m.SosHost })));

export function SosMount({ signedIn }: { readonly signedIn: boolean }) {
  if (!signedIn) return null;
  return (
    <OptionalChunk>
      <Host />
    </OptionalChunk>
  );
}

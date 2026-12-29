import { chunkView } from '@/lib/view/retryable-chunk';

import { OptionalChunk } from './optional-chunk';

/**
 * L'HÔTE DU SOMMEIL REÇU, ARMÉ DANS LE CHROME DIFFÉRÉ (#18740) — sur toutes les routes d'un compte connecté, en un
 * chunk à lui, comme « en appel » : la première peinture n'en paie rien.
 */
const Host = chunkView(() => import('./sleep-host').then((m) => ({ default: m.SleepHost })));

export function SleepMount({ signedIn }: { readonly signedIn: boolean }) {
  if (!signedIn) return null;
  return (
    <OptionalChunk>
      <Host />
    </OptionalChunk>
  );
}

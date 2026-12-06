import { lazy } from 'react';

import { OptionalChunk } from './optional-chunk';

/**
 * L'HÔTE DES CERCLES DES AVATARS, ARMÉ DANS LE CHROME DIFFÉRÉ (spec 2026-12-06 § 3) — sur toutes les routes d'un
 * compte connecté, en un chunk à lui : la première peinture n'en paie rien.
 */
const Host = lazy(() => import('./avatar-circles-host').then((m) => ({ default: m.AvatarCirclesHost })));

export function AvatarCirclesMount({ signedIn }: { readonly signedIn: boolean }) {
  if (!signedIn) return null;
  return (
    <OptionalChunk>
      <Host />
    </OptionalChunk>
  );
}

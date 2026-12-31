import { Suspense, lazy } from 'react';

import type { AppearanceScheme } from '@meeshy/shared/utils/appearance-svg';

/**
 * **LA BANNIÈRE D'UN PROFIL SANS PHOTO NI DESIGN EST VIVANTE** (#19337, #19342) — la `MeeshyLivingBanner` du kit
 * à l'accent du profil, la même pour le mien et pour celui d'un autre. Le dégradé fixe d'avant se peint au
 * premier rendu et reste le repli tant que le chunk n'est pas là : la bannière n'est jamais vide, et la boîte
 * ne change pas de taille.
 */
const Living = lazy(() => import('@/components/kit/meeshy-living-banner').then((m) => ({ default: m.MeeshyLivingBanner })));

export function ProfileLivingBanner({ accent, scheme }: { readonly accent: string; readonly scheme: AppearanceScheme }) {
  return (
    <span aria-hidden="true" data-profile-living-banner="" className="block size-full">
      <Suspense fallback={<span className="block size-full" style={{ background: `linear-gradient(135deg, color-mix(in srgb, ${accent} 42%, transparent), color-mix(in srgb, ${accent} 12%, transparent))` }} />}>
        <Living tint={accent} scheme={scheme} mode="ambient" className="size-full" />
      </Suspense>
    </span>
  );
}

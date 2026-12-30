import type { AddressGlyph } from '@meeshy/shared/utils/profile-addresses';

import { Glyph, GlyphSvg } from '@/components/glyph';
import { LINKS_GLYPHS, type LinksGlyphName } from '@/components/glyphs-links';
import { MeeshyTicket } from '@/components/kit/meeshy-ticket';
import { addressHost } from '@/lib/links/hub-face';

/** Le glyphe choisi par le propriétaire, miroir des huit choix de `Mes-Adresses.dc.html`. */
const ADDRESS_GLYPH: Readonly<Record<AddressGlyph, LinksGlyphName>> = {
  site: 'globeHemisphereWest',
  music: 'vinylRecord',
  photos: 'camera',
  videos: 'filmReel',
  shop: 'storefront',
  contact: 'envelopeSimple',
  agenda: 'calendarBlank',
  favorite: 'heart',
};

/** Le billet d'une adresse personnelle, le même sur « Mes liens » (#18880) et sur la fiche d'un autre (#19177). Masquée, elle porte un œil barré : c'est à l'hôte de le dire en mots dans le nom de son lien. */
export function AddressTicket({ title, url, glyph, isHidden = false }: { readonly title: string; readonly url: string; readonly glyph: AddressGlyph; readonly isHidden?: boolean }) {
  return (
    <MeeshyTicket
      size="compact"
      title={title}
      code={addressHost(url)}
      glyph={<GlyphSvg glyph={LINKS_GLYPHS[ADDRESS_GLYPH[glyph]]} size={16} />}
      tint="var(--ios-indigo-500)"
      {...(isHidden
        ? {
            status: (
              <span data-address-hidden="" aria-hidden="true">
                <Glyph name="eyeSlash" size={16} />
              </span>
            ),
          }
        : {})}
    />
  );
}

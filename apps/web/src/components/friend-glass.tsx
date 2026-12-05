import '@/styles/friend-glass.css';

import type { CSSProperties, ReactNode } from 'react';

import type { ServedProfileDecor } from '@meeshy/shared/types/profile-decor';

import { MeeshyBadge } from '@/components/kit/meeshy-badge';
import { MeeshyGlass, MeeshyGlassScope } from '@/components/kit/meeshy-glass-tone';
import { bannerPaint, ProfileBannerDesign, ProfileBannerFrame, useScheme } from '@/components/profile-banner-design';
import { attachmentSrc } from '@/lib/api/media-url';
import { countryMarkOf, languageMarksOf } from '@/lib/discover/person-look';
import { languageNameOf } from '@/lib/discover/suggestion-reason';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { useDecorDesigns } from '@/lib/profile-decor/use-decor-designs';

/**
 * **LA CARTE DE PERSONNE EN VERRE** (#21354) — la surface des suggestions
 * d'amis (bande de la liste, vue Amis) et des demandes : l'accent de la
 * personne dessous, sa bannière en en-tête, le verre du site unique par-dessus
 * (`styles/friend-glass.css` dit les trois calques et ce qui tient le
 * contraste). Le contenu est posé au-dessus, en flux.
 *
 * Sans `banner`, aucun en-tête : la surface est le verre teinté seul — les
 * lignes de demandes, dont la charge ne sert ni bannière ni décor de bannière.
 */
export type FriendBannerSource = {
  readonly photo: string | null;
  readonly decor: ServedProfileDecor;
  readonly height: number;
};

function FriendBanner({ banner, accent }: { readonly banner: FriendBannerSource; readonly accent: string }) {
  const designs = useDecorDesigns(banner.decor);
  const scheme = useScheme();
  const paint = bannerPaint({ image: banner.photo, design: designs.banner });
  return (
    <span aria-hidden="true" data-friend-banner={paint.kind} className="friend-glass__banner">
      {paint.kind === 'photo' ? <img src={attachmentSrc(paint.image)} alt="" loading="lazy" decoding="async" draggable={false} /> : null}
      {paint.kind === 'design' ? <ProfileBannerDesign design={paint.design} accent={accent} scheme={scheme} /> : null}
      <ProfileBannerFrame frame={designs.bannerFrame} />
    </span>
  );
}

export function FriendGlass({
  as: Tag = 'li',
  accent,
  banner,
  className,
  style,
  rowRef,
  children,
  ...rest
}: {
  readonly as?: 'li' | 'div';
  readonly rowRef?: ((element: HTMLElement | null) => void) | undefined;
  readonly accent: string;
  readonly banner?: FriendBannerSource | undefined;
  readonly className?: string;
  readonly style?: CSSProperties;
  readonly children: ReactNode;
  readonly [data: `data-${string}`]: string | undefined;
}) {
  const vars = { '--friend-accent': accent, ...(banner === undefined ? {} : { '--friend-banner-h': `${banner.height}px` }) } as CSSProperties;
  return (
    <Tag {...rest} ref={rowRef} data-friend-glass="" className={className === undefined ? 'friend-glass' : `friend-glass ${className}`} style={{ ...vars, ...style }}>
      <span aria-hidden="true" className="friend-glass__backdrop" />
      {banner === undefined ? null : <FriendBanner banner={banner} accent={accent} />}
      {/* Le verre du kit (ton `theme`, teinte `card` : la matière de `.glass .glass-card`), jamais imbriqué —
          un verre hôte lui retirerait son flou. */}
      <MeeshyGlassScope tone="theme" nested={false}>
        <MeeshyGlass as="span" aria-hidden="true" tone="theme" tint="card" className="friend-glass__pane" />
      </MeeshyGlassScope>
      {children}
    </Tag>
  );
}

const CHIP_INK = 'var(--friend-chip-ink)';

const listOf = (language: InterfaceLanguage, names: readonly string[]): string => {
  try {
    return new Intl.ListFormat([language], { style: 'long', type: 'conjunction' }).format(names);
  } catch {
    return names.join(', ');
  }
};

/**
 * **LE PAYS ET LES LANGUES D'UNE PERSONNE** — le drapeau quand le pays est
 * servi (la passerelle ne le sert que s'il diffère de celui du lecteur), puis
 * deux puces de langue au plus et « +n ». Chaque marque dit son nom dans la
 * langue de l'interface ; rien à montrer ⇒ rien ne se peint.
 */
export function personMarksSpoken(language: InterfaceLanguage, languages: readonly string[], countryCode: string | null): readonly string[] {
  const country = countryMarkOf(countryCode, language);
  const { shown, hidden } = languageMarksOf(languages);
  return [...(country === null ? [] : [country.name]), ...[...shown, ...hidden].map((code) => languageNameOf(language, code))];
}

export function PersonMarks({
  language,
  languages,
  countryCode,
  className,
}: {
  readonly language: InterfaceLanguage;
  readonly languages: readonly string[];
  readonly countryCode: string | null;
  readonly className?: string;
}) {
  const country = countryMarkOf(countryCode, language);
  const { shown, hidden } = languageMarksOf(languages);
  if (country === null && shown.length === 0) return null;
  return (
    <span data-person-marks className={className === undefined ? 'friend-marks' : `friend-marks ${className}`}>
      {country === null ? null : (
        <span role="img" data-person-country={country.code} aria-label={country.name} title={country.name} className="friend-marks__flag">
          {country.flag}
        </span>
      )}
      {shown.map((code) => (
        <span key={code} data-person-language={code}>
          <MeeshyBadge content={{ code: code.toUpperCase() }} surface="tonal" tint={CHIP_INK} size={18} label={languageNameOf(language, code)} />
        </span>
      ))}
      {hidden.length === 0 ? null : (
        <span data-person-languages-more={hidden.length}>
          <MeeshyBadge content={{ label: `+${hidden.length}` }} surface="tonal" tint={CHIP_INK} size={18} label={listOf(language, hidden.map((code) => languageNameOf(language, code)))} />
        </span>
      )}
    </span>
  );
}

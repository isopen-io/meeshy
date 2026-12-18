import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { APP_STORE_URL, GOOGLE_PLAY_URL } from '@/lib/store-links';

import { useInterfaceLanguage } from './public-header';

/**
 * LES DEUX BOUTIQUES, JUSTE SOUS LA MARQUE (#24012, D-253 ; directive porteur
 * du 2026-12-15) — les badges officiels que le pied des pages d'accès portait
 * (#16452), remontés sous « (logo) Meeshy » à la connexion et à l'inscription.
 * Sur le WEB seulement : dans la coque Capacitor, on EST déjà dans l'app.
 * L'App Store n'a qu'un badge anglais ; celui de Google Play suit la langue.
 */
export const APP_STORE_BADGE_SRC = '/store-badges/app-store-en.svg';

export function googlePlayBadgeSrc(language: InterfaceLanguage): string {
  return `/store-badges/google-play-${language}.png`;
}

const BADGE_LINK = 'grid place-items-center rounded-[10px]';

export function AuthStoreBadges({ shell = __SHELL__ }: { readonly shell?: boolean }) {
  const language = useInterfaceLanguage();
  if (shell) return null;
  return (
    <ul data-auth-stores aria-label={translate(language, 'authFooter.apps')} className="flex shrink-0 items-center justify-center gap-3">
      <li>
        <a
          href={APP_STORE_URL}
          target="_blank"
          rel="noopener noreferrer"
          data-store="app-store"
          aria-label={translate(language, 'download.appStore')}
          className={BADGE_LINK}
          style={{ minHeight: 44 }}
        >
          <img src={APP_STORE_BADGE_SRC} alt="" width={108} height={36} decoding="async" />
        </a>
      </li>
      <li>
        <a
          href={GOOGLE_PLAY_URL}
          target="_blank"
          rel="noopener noreferrer"
          data-store="google-play"
          aria-label={translate(language, 'download.googlePlay')}
          className={BADGE_LINK}
          style={{ minHeight: 44 }}
        >
          <img src={googlePlayBadgeSrc(language)} alt="" width={121} height={47} decoding="async" />
        </a>
      </li>
    </ul>
  );
}

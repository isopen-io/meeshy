import { translate, type InterfaceCatalogKey } from '@/lib/i18n-catalog';
import { appInstitutionalHref, type InstitutionalPage } from '@/lib/institutional-href';

import { useInterfaceLanguage } from './public-header';

/**
 * LE PIED DU SITE SOUS LA CONNEXION ET L'INSCRIPTION (#16452) — sur le WEB
 * seulement : la coque Capacitor EST déjà l'application.
 *
 * LES PAGES INSTITUTIONNELLES — conditions, confidentialité, contact, aide, à
 * propos — que nginx sert au chemin relatif (`institutional-href.ts`). Les
 * badges des boutiques l'ont quitté pour la marque, en haut de l'écran
 * (`auth-store-badges.tsx`, #24012) : ils ne se disent qu'une fois.
 */
const LINKS: ReadonlyArray<readonly [InstitutionalPage, InterfaceCatalogKey]> = [
  ['terms', 'authFooter.terms'],
  ['privacy', 'authFooter.privacy'],
  ['contact', 'authFooter.contact'],
  ['help', 'authFooter.help'],
  ['about', 'authFooter.about'],
];

/** Les deux documents qui engagent se lisent plus grands que le reste du pied (#25911). */
const LEGAL: ReadonlySet<InstitutionalPage> = new Set(['terms', 'privacy']);

export function AuthSiteFooter({
  shell = __SHELL__,
  omit = [],
}: {
  readonly shell?: boolean;
  /** Les pages que l'écran hôte lie déjà ailleurs — l'inscription lie les conditions et la confidentialité dans sa phrase de consentement (épure #17584, règle 2). */
  readonly omit?: readonly InstitutionalPage[];
}) {
  const language = useInterfaceLanguage();
  if (shell) return null;
  return (
    <footer data-auth-site-footer className="grid w-full shrink-0 justify-items-center px-4 pt-6 pb-4">
      <nav aria-label={translate(language, 'authFooter.links')}>
        <ul className="flex flex-wrap justify-center gap-x-1">
          {LINKS.filter(([page]) => !omit.includes(page)).map(([page, key]) => (
            <li key={page}>
              <a
                href={appInstitutionalHref(page)}
                data-auth-site-link={page}
                className={`inline-flex items-center rounded-chip px-2 ${LEGAL.has(page) ? 'text-body font-bold underline' : 'text-caption font-medium'}`}
                style={{ minHeight: 44, color: LEGAL.has(page) ? 'var(--color-ios-ink)' : 'var(--color-ios-ink-2)' }}
              >
                {translate(language, key)}
              </a>
            </li>
          ))}
        </ul>
      </nav>
    </footer>
  );
}

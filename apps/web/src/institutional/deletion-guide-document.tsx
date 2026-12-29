import { renderToStaticMarkup } from 'react-dom/server';

import { LANDING_COPY } from '../landing/landing-copy';
import { LANDING_LANGUAGES, LANGUAGE_AUTONYMS, OG_LOCALES, ROOT_LANDING_LANGUAGE, landingDirection, type LandingLanguage } from '../landing/landing-languages';
import { GlobeIcon } from '../landing/site-chrome';
import { translateAccountDeletionGuide as guide } from '../lib/i18n-account-deletion-guide';
import { BrandSignature } from './brand-signature';
import { ACCOUNT_DELETION_PATH, DELETION_SIGN_IN_HREF, DeletionGuide } from '../landing/deletion-guide';

/**
 * **LE GUIDE DE `/account/deletion` EN HTML STATIQUE, UN DOCUMENT PAR LANGUE**
 * (#21170, décision porteur du 2026-11-30, planche vitrine § 8).
 *
 * La page que Google Play lit ne dépend plus du paquet JavaScript : nginx sert
 * `account-deletion/<langue>.html` à toute adresse `/account/deletion` sans
 * jeton ni marqueur d'application, la langue venant de `?lang=` puis
 * d'`Accept-Language`. L'adresse ne change pas : le document se déclare
 * canonique sur `/account/deletion` (`?lang=` pour les six autres langues), et
 * ses sept variantes se nomment entre elles (`hreflang`).
 *
 * Deux scripts, aucun module : l'amorce du schéma (condensée dans la politique
 * de sécurité, la même que les pages institutionnelles) et
 * `/account-deletion-boot.js`, fichier de l'origine chargé en `async`, qui rend
 * la main à l'application quand un compte est là.
 */

export const ACCOUNT_DELETION_BOOT_PATH = '/account-deletion-boot.js';

/** Le fichier qu'écrit le prérendu pour une langue, relatif au `dist`. */
export const accountDeletionDocumentFile = (language: LandingLanguage): string => `account-deletion/${language}.html`;

/** L'adresse publique de la page dans une langue : la nue pour la langue racine. */
export const accountDeletionPagePath = (language: LandingLanguage): string =>
  language === ROOT_LANDING_LANGUAGE ? ACCOUNT_DELETION_PATH : `${ACCOUNT_DELETION_PATH}?lang=${language}`;

// harmony-exempt: la meta theme-color d'un document prérendu ne lit aucune variable CSS (fond sombre de la vitrine)
const THEME_COLOR_DARK = '#09090b';
// harmony-exempt: la meta theme-color d'un document prérendu ne lit aucune variable CSS (fond clair de la vitrine)
const THEME_COLOR_LIGHT = '#ffffff';

const escapeHtml = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * LE CHOIX DE LANGUE SANS SCRIPT — chaque langue est un lien vers la MÊME page
 * (`?lang=`), nommé par son autonyme et marqué `hreflang`. Dans la barre, un
 * `<details>` (la feuille `ld-language-menu` des pages institutionnelles) ;
 * dans le menu du téléphone, les puces de la vitrine.
 */
function LanguageChips({ language }: { readonly language: LandingLanguage }) {
  return (
    <>
      {LANDING_LANGUAGES.map((code) => (
        <a
          key={code}
          href={accountDeletionPagePath(code)}
          hrefLang={code}
          lang={code}
          className="ld-chip"
          {...(landingDirection(code) === 'rtl' ? { dir: 'rtl' } : {})}
          {...(code === language ? { 'aria-current': 'true' as const } : {})}
        >
          {LANGUAGE_AUTONYMS[code]}
        </a>
      ))}
    </>
  );
}

function BarLanguageMenu({ language }: { readonly language: LandingLanguage }) {
  const copy = LANDING_COPY[language];
  return (
    <details className="ld-language-menu">
      <summary className="ld-language">
        <GlobeIcon size={16} />
        <span className="ld-sr">{copy.languageLabel}</span>
        <span lang={language}>{LANGUAGE_AUTONYMS[language]}</span>
      </summary>
      <ul>
        {LANDING_LANGUAGES.map((code) => (
          <li key={code}>
            <a
              href={accountDeletionPagePath(code)}
              hrefLang={code}
              lang={code}
              {...(landingDirection(code) === 'rtl' ? { dir: 'rtl' } : {})}
              {...(code === language ? { 'aria-current': 'true' as const } : {})}
            >
              {LANGUAGE_AUTONYMS[code]}
            </a>
          </li>
        ))}
      </ul>
    </details>
  );
}

export type DeletionGuideDocumentInput = {
  readonly language: LandingLanguage;
  readonly origin: string;
  /** La feuille institutionnelle produite par Vite, puis `deletion-guide.css`, inlinées. */
  readonly sheet: string;
  readonly schemeScript: string;
  readonly version: string;
  /** Le numéro de build de la coque (#6263) ; absent sur le web. */
  readonly buildNumber?: number | null | undefined;
  readonly ogImagePath: string;
  readonly ogImageAlt: string;
};

export function deletionGuideBody(language: LandingLanguage, version: string, buildNumber?: number | null | undefined): string {
  return renderToStaticMarkup(
    <DeletionGuide
      language={language}
      languageControl={<BarLanguageMenu language={language} />}
      menuLanguageControl={<LanguageChips language={language} />}
      signIn={(label) => (
        <a href={DELETION_SIGN_IN_HREF} className="ld-btn ld-btn--primary ld-btn--large">
          {label}
        </a>
      )}
      footerEnd={
        <div className="ld-wrap ld-footer-signature">
          <BrandSignature version={version} buildNumber={buildNumber} language={language} />
        </div>
      }
    />,
  );
}

export function deletionGuideDocument(input: DeletionGuideDocumentInput): string {
  const { language, origin } = input;
  const title = guide(language, 'accountDeletion.guide.title');
  const description = guide(language, 'accountDeletion.guide.intro');
  const url = `${origin}${accountDeletionPagePath(language)}`;
  const image = `${origin}${input.ogImagePath}`;
  const alternates = LANDING_LANGUAGES.map(
    (code) => `<link rel="alternate" hreflang="${code}" href="${escapeHtml(`${origin}${accountDeletionPagePath(code)}`)}">`,
  );
  return `<!doctype html>
<html lang="${language}" dir="${landingDirection(language)}" class="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="dark light">
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(description)}">
<link rel="canonical" href="${escapeHtml(url)}">
${alternates.join('\n')}
<link rel="alternate" hreflang="x-default" href="${escapeHtml(`${origin}${ACCOUNT_DELETION_PATH}`)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Meeshy">
<meta property="og:locale" content="${OG_LOCALES[language]}">
<meta property="og:title" content="${escapeHtml(title)}">
<meta property="og:description" content="${escapeHtml(description)}">
<meta property="og:url" content="${escapeHtml(url)}">
<meta property="og:image" content="${escapeHtml(image)}">
<meta property="og:image:alt" content="${escapeHtml(input.ogImageAlt)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="${THEME_COLOR_DARK}" media="(prefers-color-scheme: dark)">
<meta name="theme-color" content="${THEME_COLOR_LIGHT}" media="(prefers-color-scheme: light)">
<link rel="icon" href="/favicon-48.png" type="image/png" sizes="48x48">
<style>${input.sheet}</style>
<script>${input.schemeScript}</script>
<script src="${ACCOUNT_DELETION_BOOT_PATH}" async></script>
</head>
<body>${deletionGuideBody(language, input.version, input.buildNumber)}</body>
</html>
`;
}

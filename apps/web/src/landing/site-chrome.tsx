import type { ReactNode } from 'react';

import { getLanguageInfo } from '@meeshy/shared/utils/languages';

import { BRAND_LOGO_PATH } from '@/lib/brand';

import type { LandingCopy } from './landing-copy';
import { LANDING_LANGUAGES, LANGUAGE_AUTONYMS, landingDirection, landingPath, type LandingLanguage } from './landing-languages';

/**
 * L'EN-TÊTE ET LE PIED DE meeshy.me (#10071) — posés par la landing (#10002),
 * portés par toutes les pages statiques : les sept pages institutionnelles
 * (prérendues) et `/download` (écran de l'application).
 *
 * Trois rendus, un markup : `react-dom/server` dans les deux prérendus, Preact
 * (alias de `react`) dans l'application. Le composant ne lit ni session, ni
 * réseau, ni magasin ; sa feuille est `src/styles/site-chrome.css`, importée
 * par chacune des trois feuilles qui le servent (`landing.css`,
 * `institutional.css`, et l'écran `/download` lui-même — jamais `app.css` : la
 * première peinture de l'application ne paie pas un en-tête qu'elle ne rend pas).
 *
 * `onLanding` distingue la seule chose qui change d'un hôte à l'autre : sur la
 * landing, les ancres (`#comment`, `#world`) sont dans la page ; ailleurs, elles
 * visent la landing de la langue de la page. Aucune porte « Entrer sans
 * compte » : l'entrée anonyme dans World Wide ne passe plus que par le QR de la
 * landing, flashé vers `/world` (#10784).
 * Un seul bouton, le même pour tous et sur chaque page : « Mes conversations »,
 * vers `/chats` (#12500, demande porteur du 2026-10-23). L'en-tête ne demande
 * pas qui est là — il n'y a donc rien à basculer avant la première peinture :
 * c'est la garde de route (`lib/session-guard.ts`) qui envoie vers `/login` un
 * visiteur sans compte, et la connexion le ramène sur `/chats`.
 *
 * À côté, « Télécharger », vers `/download` (#16407, demande porteur du
 * 2026-11-05) : un bouton discret, HORS de la `nav`. Sur téléphone (≤ 640 px),
 * la navigation, la langue et « Télécharger » quittent la barre pour le menu
 * `<details>` (#21170) : la barre tient sur une rangée. `/download` est une
 * route de l'application, servie sur place partout, coque comprise : son
 * adresse est le chemin, comme `/chats` et `/account/deletion`.
 */
export const GlobeIcon = ({ size }: { readonly size: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
    <circle cx="12" cy="12" r="9" />
    <path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z" />
  </svg>
);

export type SiteHeaderProps = {
  readonly language: LandingLanguage;
  readonly copy: LandingCopy;
  readonly onLanding: boolean;
  readonly languageControl: ReactNode;
  /** L'adresse d'une page du site : le chemin sur le web, l'origine publique dans la coque (#12930), comme `SiteFooter.siteHref`. */
  readonly siteHref?: (path: string) => string;
  /** Pas de lien vers la page où l'on est : `/download` ne se propose pas à elle-même « Télécharger » (épure #17584, règle 2). */
  readonly hideDownload?: boolean;
  /** La page où l'on est : l'onglet « Aide » se marque sur `/help` comme sur `/faq` (#21170). */
  readonly current?: SitePage;
  /** Le choix de langue du MENU d'une page traduite sur place (`/download`) ; ailleurs, les sept liens vers les landings. */
  readonly menuLanguageControl?: ReactNode;
};

const MenuIcon = () => (
  <svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
    <path d="M4 7h16M4 12h16M4 17h16" />
  </svg>
);

const currentPage = (current: boolean) => (current ? { 'aria-current': 'page' as const } : {});

/**
 * LES SEPT LANGUES EN LIENS (#10071, #21170) — chacune vers la landing de sa
 * langue, nommée par son autonyme et marquée `hreflang`, sans script. Celle de
 * la page est marquée : `page` sur la landing (le lien EST la page), `true`
 * ailleurs (c'est la langue, pas la page).
 */
function LanguageChips({ language, onLanding, siteHref }: { readonly language: LandingLanguage; readonly onLanding: boolean; readonly siteHref: (path: string) => string }) {
  return (
    <>
      {LANDING_LANGUAGES.map((code) => (
        <a
          key={code}
          href={siteHref(landingPath(code))}
          hrefLang={code}
          lang={code}
          className="ld-chip"
          {...(landingDirection(code) === 'rtl' ? { dir: 'rtl' } : {})}
          {...(code === language ? { 'aria-current': onLanding ? ('page' as const) : ('true' as const) } : {})}
        >
          {LANGUAGE_AUTONYMS[code]}
        </a>
      ))}
    </>
  );
}

/**
 * L'EN-TÊTE TIENT SUR UNE RANGÉE (#21170, planche vitrine § 3). Sur grand
 * écran : la marque, la navigation, la langue, « Télécharger », « Mes
 * conversations ». Sur téléphone (≤ 640 px) : la marque, « Mes
 * conversations » et le MENU — un `<details>` que le navigateur ouvre et
 * ferme sans une ligne de script (les pages institutionnelles n'en chargent
 * aucun, et le `popover` manque à Safari iOS 16). La navigation, « Télécharger »
 * et la langue y passent ; la feuille se pose sous la barre.
 */
export function SiteHeader({
  language,
  copy,
  onLanding,
  languageControl,
  siteHref = (path) => path,
  hideDownload = false,
  current,
  menuLanguageControl,
}: SiteHeaderProps) {
  const anchor = (id: string): string => (onLanding ? `#${id}` : siteHref(`${landingPath(language)}#${id}`));
  const onHelp = current === 'help' || current === 'faq';
  return (
    <header className="ld-header">
      <div className="ld-wrap ld-bar">
        <a href={siteHref(landingPath(language))} className="ld-brand">
          <img src={BRAND_LOGO_PATH} alt="" width={36} height={36} />
          <span className="ld-wordmark">Meeshy</span>
        </a>
        <nav className="ld-nav" aria-label={copy.navLabel}>
          <a href={anchor('comment')}>{copy.navHow}</a>
          <a href={anchor('world')}>{copy.navWorld}</a>
          <a href={siteHref('/help')} {...currentPage(onHelp)}>
            {copy.help}
          </a>
        </nav>
        <span className="ld-spacer" />
        <span className="ld-bar-language">{languageControl}</span>
        {hideDownload ? null : (
          <a href="/download" className="ld-btn ld-btn--ghost" data-download>
            {copy.navDownload}
          </a>
        )}
        <a href="/chats" className="ld-btn ld-btn--primary" data-my-conversations>
          {copy.myConversations}
        </a>
        <details className="ld-menu">
          <summary className="ld-menu-button">
            <MenuIcon />
            <span className="ld-sr">{copy.menuLabel}</span>
          </summary>
          <div className="ld-sheet">
            <nav aria-label={copy.navLabel}>
              <a href={anchor('comment')} className="ld-menu-link">
                {copy.navHow}
              </a>
              <a href={anchor('world')} className="ld-menu-link">
                {copy.navWorld}
              </a>
              <a href={siteHref('/help')} className="ld-menu-link" {...currentPage(onHelp)}>
                {copy.menuHelp}
              </a>
              {hideDownload ? null : (
                <a href="/download" className="ld-menu-link">
                  {copy.download}
                </a>
              )}
            </nav>
            <div className="ld-sheet-languages" role="group" aria-label={copy.languageLabel}>
              {menuLanguageControl ?? <LanguageChips language={language} onLanding={onLanding} siteHref={siteHref} />}
            </div>
          </div>
        </details>
      </div>
    </header>
  );
}

/**
 * LA LISTE DÉROULANTE DES LANGUES — un `<select>` natif dans sa pastille : la
 * liste est celle du navigateur ou du système (flottante, au clavier, au
 * lecteur d'écran, sur mobile, de droite à gauche), sans une ligne de script
 * pour l'ouvrir. Deux usages, un markup :
 *
 * - `purpose: 'page'` (défaut) — la langue de la PAGE : la landing (son script
 *   suit `data-landing-language`) et `/download` (traduite, qui passe
 *   `onSelect` : la page change de langue sur place) ;
 * - `purpose: 'reading'` (#10098) — la langue de LECTURE dans World Wide, posée
 *   avant « Entrer » sur `/world` (`onSelect`). Elle ne change pas la page. Chaque option
 *   commence par son drapeau (`getLanguageInfo(code).flag`, la source unique) :
 *   la pastille montre donc celui de la langue choisie à la place du globe,
 *   sans une ligne de script pour le suivre.
 */
export type LanguageSelectProps = {
  readonly language: LandingLanguage;
  /** Le nom accessible de la liste. */
  readonly label: string;
  readonly onSelect?: (language: LandingLanguage) => void;
  readonly purpose?: 'page' | 'reading';
  readonly describedBy?: string;
};

export function LanguageSelect({ language, label, onSelect, purpose = 'page', describedBy }: LanguageSelectProps) {
  const reading = purpose === 'reading';
  const options = LANDING_LANGUAGES.map((code) => (
    <option
      key={code}
      value={code}
      lang={code}
      dir={landingDirection(code) === 'rtl' ? 'rtl' : undefined}
    >
      {reading ? `${getLanguageInfo(code).flag} ${LANGUAGE_AUTONYMS[code]}` : LANGUAGE_AUTONYMS[code]}
    </option>
  ));
  const marker = reading
    ? { name: 'language', 'data-world-language': true }
    : onSelect === undefined
      ? { 'data-landing-language': true }
      : { 'data-download-language': true };
  return (
    <label className="ld-language">
      {reading ? null : <GlobeIcon size={16} />}
      <span className="ld-sr">{label}</span>
      {onSelect === undefined ? (
        <select {...marker} defaultValue={language} aria-describedby={describedBy}>
          {options}
        </select>
      ) : (
        <select
          {...marker}
          value={language}
          aria-describedby={describedBy}
          onChange={(event) => {
            const chosen = LANDING_LANGUAGES.find((code) => code === event.currentTarget.value);
            if (chosen !== undefined) onSelect(chosen);
          }}
        >
          {options}
        </select>
      )}
    </label>
  );
}

const FOOTER_PAGES = ['about', 'help', 'faq', 'contact', 'partners', 'privacy', 'terms', 'child-safety', 'minors', 'download'] as const;

export type SitePage = (typeof FOOTER_PAGES)[number];

/**
 * UNE ENTRÉE DU PIED : une page du site (`SitePage`, que `pageHref` résout),
 * l'ancre World Wide de la landing, ou la suppression de compte — une route
 * de l'application, servie sur place partout, coque comprise, à l'adresse
 * déclarée à Google Play (`/account/deletion`, jamais renommée).
 */
type FooterEntry = { readonly kind: 'page'; readonly page: SitePage } | { readonly kind: 'world' } | { readonly kind: 'deletion' };

const page = (name: SitePage): FooterEntry => ({ kind: 'page', page: name });

const FOOTER_GROUPS = [
  { heading: 'footerProduct', entries: [{ kind: 'world' }, page('download'), page('partners'), page('about')] },
  { heading: 'help', entries: [page('help'), page('faq'), page('contact')] },
  { heading: 'footerLegal', entries: [page('privacy'), page('terms'), page('child-safety'), { kind: 'deletion' }] },
] as const satisfies ReadonlyArray<{ readonly heading: keyof LandingCopy; readonly entries: readonly FooterEntry[] }>;

/** Le groupe du pied qui range une page — le premier pas du fil d'Ariane des pages statiques (#21170). */
export const footerGroupOf = (copy: LandingCopy, name: SitePage): string | undefined => {
  const group = FOOTER_GROUPS.find((candidate) => candidate.entries.some((entry) => entry.kind === 'page' && entry.page === name));
  return group === undefined ? undefined : copy[group.heading];
};

/** Le nom d'une page du site, tel que le pied et le fil d'Ariane le disent. */
export const sitePageLabel = (copy: LandingCopy, name: SitePage): string => (name === 'help' ? copy.helpCenter : copy[name]);

export type SiteFooterProps = {
  readonly language: LandingLanguage;
  readonly copy: LandingCopy;
  /** Sur la landing, World Wide est une ancre de la page et le lien de sa propre langue est la page courante (`aria-current`). */
  readonly onLanding: boolean;
  /** L'adresse d'une page statique : `/<page>` sur le web, l'origine publique dans la coque. */
  readonly pageHref?: (page: SitePage) => string;
  /** L'adresse d'un chemin du site hors des pages (la landing et ses ancres) : le chemin sur le web, l'origine publique dans la coque (#12930). */
  readonly siteHref?: (path: string) => string;
  /** La rangée des landings par langue — absente là où l'en-tête change déjà la langue de la page. */
  readonly languageLinks?: boolean;
  /** Les pages qui ne se proposent pas ici (la page courante, déjà dite par le titre). */
  readonly omit?: readonly SitePage[];
  /** Sur `/account/deletion`, « Supprimer mon compte » ne se propose pas à elle-même (planche vitrine § 3). */
  readonly omitDeletion?: boolean;
  /** Le rare, rangé derrière un « Plus » : les pages nommées ne sont plus au repos, elles restent atteignables (épure #17584, règle 6). */
  readonly more?: { readonly pages: readonly SitePage[]; readonly label: string };
  readonly children?: ReactNode;
};

/**
 * LE PIED EN TROIS GROUPES (#21170, planche vitrine § 3) — Produit, Aide,
 * Légal, sous la marque et sa phrase ; puis la rangée des langues, puis le ©
 * et la signature (`children`). « Supprimer mon compte » est au groupe Légal
 * de chaque page : la page qu'exige Google se trouve depuis n'importe où.
 * Une page omise ne se propose pas ; un groupe vidé disparaît.
 */
export function SiteFooter({
  language,
  copy,
  onLanding,
  pageHref = (name) => `/${name}`,
  siteHref = (path) => path,
  languageLinks = true,
  omit = [],
  omitDeletion = false,
  more,
  children,
}: SiteFooterProps) {
  const rest = FOOTER_PAGES.filter((name) => !omit.includes(name) && more !== undefined && more.pages.includes(name));
  const shown = (entry: FooterEntry): boolean => {
    if (entry.kind === 'deletion') return !omitDeletion;
    return entry.kind !== 'page' || (!omit.includes(entry.page) && !rest.includes(entry.page));
  };
  const link = (entry: FooterEntry): ReactNode => {
    if (entry.kind === 'world') return <a href={onLanding ? '#world' : siteHref(`${landingPath(language)}#world`)}>{copy.navWorld}</a>;
    if (entry.kind === 'deletion') return <a href="/account/deletion">{copy.deleteAccount}</a>;
    return <a href={pageHref(entry.page)}>{sitePageLabel(copy, entry.page)}</a>;
  };
  const groups = FOOTER_GROUPS.map((group) => ({ heading: copy[group.heading], entries: group.entries.filter(shown) })).filter((group) => group.entries.length > 0);
  return (
    <footer className="ld-footer">
      <div className="ld-wrap">
        <div className="ld-footer-grid">
          <div className="ld-footer-about">
            <a href={siteHref(landingPath(language))} className="ld-brand">
              <img src={BRAND_LOGO_PATH} alt="" width={30} height={30} loading="lazy" decoding="async" />
              <span className="ld-footer-name">Meeshy</span>
            </a>
            <p>{copy.footerTagline}</p>
          </div>
          <nav className="ld-footer-groups" aria-label={copy.footerLabel}>
            {groups.map((group) => (
              <div key={group.heading} className="ld-footer-group"><h2 className="ld-footer-heading">{group.heading}</h2><ul>{group.entries.map((entry) => (
                <li key={entry.kind === 'page' ? entry.page : entry.kind}>{link(entry)}</li>
              ))}</ul></div>
            ))}
          </nav>
        </div>
        {more === undefined || rest.length === 0 ? null : (
          <details className="ld-footer-more">
            <summary>{more.label}</summary>
            <span className="ld-footer-more-links">
              {rest.map((name) => (
                <a key={name} href={pageHref(name)}>
                  {name === 'help' ? copy.helpCenter : copy[name]}
                </a>
              ))}
            </span>
          </details>
        )}
        {languageLinks ? (
          <nav className="ld-footer-langs" aria-label={copy.languageLabel}>
            <LanguageChips language={language} onLanding={onLanding} siteHref={siteHref} />
          </nav>
        ) : null}
        <p className="ld-footer-legal">© Meeshy</p>
      </div>
      {children}
    </footer>
  );
}

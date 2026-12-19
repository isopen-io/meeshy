import type { ReactNode } from 'react';

import { LANDING_COPY } from './landing-copy';
import type { LandingLanguage } from './landing-languages';
import { SiteFooter, SiteHeader, type SitePage } from './site-chrome';
import { translateAccountDeletionGuide as guide, type AccountDeletionGuideKey } from '../lib/i18n-account-deletion-guide';

/**
 * **LE GUIDE DE `/account/deletion`, VU SANS COMPTE** (#9921, #21170, planche
 * vitrine § 8) — l'adresse que la fiche Google Play déclare
 * (`apps/web/android/play/app-content.md`). Google exige que cette page, lue
 * sans compte, nomme l'appli, décrive les étapes, dise ce qui est supprimé et
 * ce qui est conservé, et donne le délai.
 *
 * Une page d'INFORMATION dans le cadre de la vitrine : l'en-tête et le pied de
 * meeshy.me, le fil « Légal › Supprimer mon compte », aucun glyphe d'alerte.
 * Un balisage, deux rendus :
 *
 * - le document STATIQUE des sept langues (`institutional/
 *   deletion-guide-document.tsx`), que nginx sert quand l'adresse n'a ni
 *   jeton ni marqueur d'application : la page que Google lit ne dépend pas du
 *   paquet JavaScript ;
 * - l'écran de l'application (`routes/account-deletion-guide.tsx`), quand le
 *   service worker ou la coque servent la coquille.
 *
 * Le composant ne lit ni session, ni réseau, ni magasin : l'hôte lui passe le
 * choix de langue et l'adresse de connexion. Sa feuille est
 * `src/styles/deletion-guide.css`.
 *
 * Chaque phrase décrit ce que la passerelle FAIT
 * (`processAccountDeletionRequests`, `purgeAccountIsolatedData`,
 * `anonymizeUserIdentity`, `anonymizeMessagesOfDeletedAccount`,
 * `purgeMediaOfDeletedAccount`) : le texte des publications et des
 * commentaires n'est purgé par aucune d'elles, la page le dit conservé.
 */

export const DELETION_CONTACT_EMAIL = 'privacy@meeshy.me';

/** L'adresse déclarée à Google Play — jamais renommée, jamais redirigée. */
export const ACCOUNT_DELETION_PATH = '/account/deletion';

const STEPS = [
  'accountDeletion.guide.step.signIn',
  'accountDeletion.guide.step.confirm',
  'accountDeletion.guide.step.email',
  'accountDeletion.guide.step.wait',
] as const satisfies readonly AccountDeletionGuideKey[];

const DELETED = [
  'accountDeletion.guide.deleted.profile',
  'accountDeletion.guide.deleted.access',
  'accountDeletion.guide.deleted.messages',
  'accountDeletion.guide.deleted.other',
] as const satisfies readonly AccountDeletionGuideKey[];

const KEPT = [
  'accountDeletion.guide.kept.messages',
  'accountDeletion.guide.kept.posts',
  'accountDeletion.guide.kept.packs',
  'accountDeletion.guide.kept.stats',
] as const satisfies readonly AccountDeletionGuideKey[];

/** L'adresse de connexion qui ramène ici : `href('login')` et `href('accountDeletion')`, écrits en chaîne parce que le prérendu ne charge pas la table des routes. */
export const DELETION_SIGN_IN_HREF = `/login?next=${encodeURIComponent(ACCOUNT_DELETION_PATH)}`;

/** Le délai de grâce, dit en chiffres dans la carte : celui de `GRACE_PERIOD_DAYS` (passerelle). */
const GRACE_DAYS = 30;

/** Le nom du fil d'Ariane, dans la langue de la page : la copie de la landing n'en porte pas. */
const BREADCRUMB_LABEL = {
  fr: 'Fil d’Ariane',
  en: 'Breadcrumb',
  es: 'Ruta de navegación',
  pt: 'Trilha de navegação',
  de: 'Brotkrümelnavigation',
  it: 'Percorso di navigazione',
  ar: 'مسار التنقل',
} as const satisfies Readonly<Record<LandingLanguage, string>>;

export type DeletionGuideProps = {
  readonly language: LandingLanguage;
  /** Le choix de langue de la barre (grand écran). */
  readonly languageControl: ReactNode;
  /** Le choix de langue du menu (téléphone). */
  readonly menuLanguageControl: ReactNode;
  /**
   * Le lien « Se connecter pour supprimer mon compte » : se connecter, puis
   * revenir ici, où la demande se fait. Le document statique pose un `<a>`,
   * l'application le lien de son routeur ; chacun porte le bouton principal
   * de la vitrine, `ld-btn ld-btn--primary ld-btn--large`, qui répond à l'appui.
   */
  readonly signIn: (label: string) => ReactNode;
  /** Une adresse du site : le chemin sur le web, l'origine publique dans la coque. */
  readonly siteHref?: (path: string) => string;
  /** L'adresse d'une page statique du pied : `/<page>` sur le web, l'origine publique dans la coque. */
  readonly pageHref?: (page: SitePage) => string;
  /** Ce qui ferme le pied (la signature de marque du document statique). */
  readonly footerEnd?: ReactNode;
};

function Breadcrumb({ language }: { readonly language: LandingLanguage }) {
  const copy = LANDING_COPY[language];
  return (
    <nav className="dg-crumb" aria-label={BREADCRUMB_LABEL[language]}>
      <ol>
        <li>{copy.footerLegal}</li>
        <li>
          <a href={ACCOUNT_DELETION_PATH} aria-current="page">
            {copy.deleteAccount}
          </a>
        </li>
      </ol>
    </nav>
  );
}

function Card({ className, title, children }: { readonly className: string; readonly title: string; readonly children: ReactNode }) {
  return (
    <section className={`dg-card ${className}`}>
      <h2>{title}</h2>
      {children}
    </section>
  );
}

function Items({ language, keys, kept }: { readonly language: LandingLanguage; readonly keys: readonly AccountDeletionGuideKey[]; readonly kept: boolean }) {
  return (
    <ul role="list" className={kept ? 'dg-list dg-list--kept' : 'dg-list'}>
      {keys.map((key) => (
        <li key={key}>{guide(language, key)}</li>
      ))}
    </ul>
  );
}

export function DeletionGuide({ language, languageControl, menuLanguageControl, signIn, siteHref = (path) => path, pageHref = (page) => `/${page}`, footerEnd }: DeletionGuideProps) {
  const copy = LANDING_COPY[language];
  return (
    <div className="dg-page" data-deletion-guide={language}>
      <SiteHeader
        language={language}
        copy={copy}
        onLanding={false}
        languageControl={languageControl}
        menuLanguageControl={menuLanguageControl}
        siteHref={siteHref}
      />
      <main id="contenu" className="dg-main">
        <div className="dg-head">
          <Breadcrumb language={language} />
          <h1 className="dg-h1">{guide(language, 'accountDeletion.guide.title')}</h1>
          <p className="dg-intro">{guide(language, 'accountDeletion.guide.intro')}</p>
        </div>
        <div className="dg-body">
          <section className="dg-steps">
            <h2 className="dg-h2">{guide(language, 'accountDeletion.guide.steps.title')}</h2>
            <ol role="list" className="dg-stepper">
              {STEPS.map((key, index) => (
                <li key={key} data-n={index + 1}>
                  {guide(language, key)}
                </li>
              ))}
            </ol>
            {signIn(guide(language, 'accountDeletion.guide.signIn'))}
          </section>
          <Card className="dg-deleted" title={guide(language, 'accountDeletion.guide.deleted.title')}>
            <Items language={language} keys={DELETED} kept={false} />
          </Card>
          <Card className="dg-kept" title={guide(language, 'accountDeletion.guide.kept.title')}>
            <Items language={language} keys={KEPT} kept />
          </Card>
          <Card className="dg-delay" title={guide(language, 'accountDeletion.guide.delay.title')}>
            <span className="dg-delay-figure" aria-hidden="true">
              {GRACE_DAYS}
            </span>
            <p>{guide(language, 'accountDeletion.guide.delay.body')}</p>
          </Card>
          <Card className="dg-help" title={guide(language, 'accountDeletion.guide.noAccess.title')}>
            <p>{guide(language, 'accountDeletion.guide.noAccess.body')}</p>
            <a href={`mailto:${DELETION_CONTACT_EMAIL}`} className="ld-btn ld-btn--ghost">
              {DELETION_CONTACT_EMAIL}
            </a>
          </Card>
        </div>
      </main>
      <SiteFooter language={language} copy={copy} onLanding={false} pageHref={pageHref} siteHref={siteHref} languageLinks={false} omitDeletion>
        {footerEnd}
      </SiteFooter>
    </div>
  );
}

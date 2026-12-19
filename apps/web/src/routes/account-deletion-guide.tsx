import '@/styles/site-chrome.css';
import '@/styles/deletion-guide.css';

import { ACCOUNT_DELETION_PATH, DeletionGuide } from '@/landing/deletion-guide';
import { LANDING_COPY } from '@/landing/landing-copy';
import { LanguageSelect, type SitePage } from '@/landing/site-chrome';
import { appInstitutionalHref, appSiteHref } from '@/lib/institutional-href';
import { setInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { Link } from '@/routes/route-table';

/**
 * **`/account/deletion` VU DÉCONNECTÉ, DANS L'APPLICATION** (#9921, #21170).
 *
 * Le guide est le MÊME balisage que le document statique que nginx sert à un
 * visiteur sans session (`landing/deletion-guide.tsx`) : l'application
 * ne le rend que lorsque c'est elle qui tient l'adresse — le service worker d'un
 * lecteur qui revient sert la coquille, la coque n'a pas de nginx. La page est
 * TRADUITE : son sélecteur change la langue sur place (`setInterfaceLanguage`,
 * retenu pour l'application), comme `/download`. Ses deux feuilles sont
 * importées ICI, dans le morceau de l'écran — jamais dans `app.css`.
 *
 * La demande elle-même reste sous session ET mot de passe (#4183) : se
 * connecter ramène ici (`?next=`), où la page connectée la reçoit.
 */

const chooseLanguage = (language: InterfaceLanguage): void => {
  void setInterfaceLanguage(language);
};

const sitePageHref = (page: SitePage): string => (page === 'download' ? '/download' : appInstitutionalHref(page));

export function DeletionGuidePage({ language }: { readonly language: InterfaceLanguage }) {
  const languageLabel = LANDING_COPY[language].languageLabel;
  const control = <LanguageSelect language={language} label={languageLabel} onSelect={chooseLanguage} />;
  return (
    <DeletionGuide
      language={language}
      languageControl={control}
      menuLanguageControl={control}
      signIn={(label) => (
        <Link to="login" search={{ next: ACCOUNT_DELETION_PATH }} className="ld-btn ld-btn--primary ld-btn--large">
          {label}
        </Link>
      )}
      siteHref={appSiteHref}
      pageHref={sitePageHref}
    />
  );
}

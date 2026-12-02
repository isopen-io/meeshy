import type { LandingCopy } from '../landing/landing-copy';
import { LANDING_LANGUAGES, LANGUAGE_AUTONYMS, landingPath, type LandingLanguage } from '../landing/landing-languages';
import { GlobeIcon } from '../landing/site-chrome';

/**
 * LE SÉLECTEUR DES PAGES QUI NE SONT PAS TRADUITES (#10071) — les sept pages
 * institutionnelles, rédigées en français seulement.
 *
 * Il ne PRÉTEND pas traduire la page : chaque langue est un LIEN vers la
 * landing de cette langue, nommé par son autonyme et marqué `hreflang`, et il
 * fonctionne sans script (`<details>`), comme la page qui le porte. Choisir
 * « English » sur « Confidentialité » mène à meeshy.me/en, jamais à une
 * politique de confidentialité qui n'existe pas en anglais.
 *
 * Il vit avec les pages qui le rendent, et sa feuille dans la leur
 * (`institutional.css`) : la landing et `/download` n'en paient rien (#21170).
 */
export function LanguageMenu({ language, copy }: { readonly language: LandingLanguage; readonly copy: LandingCopy }) {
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
            <a href={landingPath(code)} hrefLang={code} lang={code}>
              {LANGUAGE_AUTONYMS[code]}
            </a>
          </li>
        ))}
      </ul>
    </details>
  );
}

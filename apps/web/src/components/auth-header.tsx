import type { ComponentProps } from 'react';

import { translate } from '@/lib/i18n-catalog';
import { useShortViewport } from '@/lib/view/short-viewport';
import { Link } from '@/routes/route-table';

import { AuthTitle } from './auth-chrome';
import { AuthStoreBadges } from './auth-store-badges';
import { BrandMark } from './brand-mark';
import { Glyph } from './glyph';
import { InterfaceLanguageSelect, useInterfaceLanguage } from './public-header';

type RouteTarget = ComponentProps<typeof Link>['to'];

/**
 * L'EN-TÊTE DES PAGES D'ACCÈS (#16452) — UN composant pour la connexion,
 * l'inscription, le lien par e-mail, le mot de passe oublié, le nouveau mot de
 * passe, la vérification d'e-mail et l'accueil. Aucune de ces pages ne porte
 * plus son propre en-tête (ni la croix de l'inscription, ni la barre titrée
 * des autres) : la même rangée, dans le même ordre, partout.
 *
 * 1. LE RETOUR `<` — il remplace la croix (D-72). Il REFERME (`replace`) vers
 *    l'écran que la page désigne, jamais `history.back()` : sur un lien
 *    profond ou un démarrage à froid, l'historique ne porte aucune page de
 *    l'application et le geste sortirait de Meeshy (revue de #5555, défaut 3).
 *    Le chevron se retourne en arabe (`rtl:-scale-x-100`) : il pointe vers
 *    le DÉBUT de la ligne, là d'où l'on vient.
 * 2. LE SÉLECTEUR DE LANGUE — celui du site ; la coque installée le tait
 *    (porteur, 2026-10-14 : elle suit la langue de l'appareil).
 * 3. LE BLASON, SOUS LA RANGÉE (#24012, D-253) — « (logo) Meeshy » en grand,
 *    centré, sur UNE ligne, un seul lien vers `/` (son nom accessible,
 *    « Accueil de Meeshy », contient le texte lu) ; les deux boutiques juste
 *    après. Le même sur toutes les pages d'accès. Sur un téléphone court, ou
 *    quand l'écran le demande (`blazon="none"`), il cède : la marque revient
 *    alors, petite, dans la rangée — elle ne se dit jamais deux fois. `bare` :
 *    l'accueil, dont le corps porte la marque — ni blason, ni petite marque.
 *    Sans `back` (l'accueil de la coque, que l'on ne quitte que par ses deux
 *    portes), aucun retour : un espaceur de 44 px garde la langue à sa place.
 *
 * Le titre, quand l'écran en a un, ouvre le CONTENU sous le blason.
 */
export function AuthHeader({
  back,
  backSearch,
  title,
  languageChoice = !__SHELL__,
  blazon = 'stores',
  brandHeading = false,
}: {
  readonly back?: RouteTarget | undefined;
  /** Ce que le retour TRANSMET à l'écran qu'il rouvre — l'invitation,
   * l'adresse déjà tapée (#8216). */
  readonly backSearch?: Readonly<Record<string, string | undefined>>;
  readonly title?: string;
  readonly languageChoice?: boolean;
  /** `stores` : la marque puis les boutiques. `brand` : la marque seule, qui
   * ne cède pas au téléphone court (un écran d'arrêt, le second facteur). `none` : rien sous la rangée. */
  readonly blazon?: 'stores' | 'brand' | 'none' | 'bare';
  /** La marque EST le titre de premier niveau (la connexion, qui se nomme
   * au second) ; ailleurs la page porte le sien. */
  readonly brandHeading?: boolean;
}) {
  const language = useInterfaceLanguage();
  const shortViewport = useShortViewport();
  const showsBlazon = blazon === 'brand' || (blazon === 'stores' && !shortViewport);
  const showsRowBrand = blazon !== 'bare' && !showsBlazon;
  return (
    <>
      <header data-auth-header className="flex w-full shrink-0 items-center gap-1 px-2 pt-1">
        {back === undefined ? (
          <span aria-hidden="true" className="shrink-0" style={{ minHeight: 44, minWidth: 44 }} />
        ) : (
          <Link
            to={back}
            {...(backSearch === undefined ? {} : { search: backSearch })}
            replace
            data-auth-back
            aria-label={translate(language, 'common.back')}
            className="grid shrink-0 place-items-center rounded-chip"
            style={{ minHeight: 44, minWidth: 44, color: 'var(--color-ios-ink-2)' }}
          >
            <Glyph name="caretLeft" size={22} className="rtl:-scale-x-100" />
          </Link>
        )}
        {showsRowBrand ? (
          <Link
            to="home"
            data-auth-home
            aria-label={translate(language, 'publicHeader.home')}
            className="flex min-w-0 items-center gap-2 whitespace-nowrap rounded-chip px-1"
            style={{ minHeight: 44, color: 'var(--color-ios-ink)' }}
          >
            <BrandMark size={28} lineWidth={3} />
            <span className="text-title font-bold" translate="no">
              Meeshy
            </span>
          </Link>
        ) : null}
        <span className="flex-1" />
        {languageChoice ? <InterfaceLanguageSelect language={language} /> : null}
      </header>
      {showsBlazon ? (
        <div data-auth-blazon className="grid w-full shrink-0 justify-items-center gap-2 px-6 pt-1">
          <Link to="home" data-auth-home aria-label={translate(language, 'publicHeader.home')} className="btn-press grid place-items-center rounded-chip" style={{ minHeight: 44 }}>
            <AuthTitle gradient="login" inline heading={brandHeading ? 'h1' : 'p'} />
          </Link>
          {blazon === 'stores' ? <AuthStoreBadges /> : null}
        </div>
      ) : null}
      {title === undefined ? null : (
        <h1 className="shrink-0 px-6 pt-2 text-center text-title font-semibold" style={{ color: 'var(--color-ios-ink)' }}>
          {title}
        </h1>
      )}
    </>
  );
}

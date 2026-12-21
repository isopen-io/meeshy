import { translateInvite, type InvitePluralBase } from './i18n-invite-catalog';
import type { InterfaceLanguage } from './interface-language';

/**
 * Sans paramètre, `translateInvite` rend la valeur BRUTE du catalogue chargé (et
 * lève s'il ne l'est pas) : `undefined` pour une forme de pluriel que la langue
 * ne porte pas. Lire par elle garde le module du catalogue, qui part au premier
 * écran, inchangé.
 */
const formOf = translateInvite as (language: InterfaceLanguage, key: string) => string | undefined;

const pluralRules = new Map<InterfaceLanguage, Intl.PluralRules>();

const pluralCategory = (language: InterfaceLanguage, count: number): Intl.LDMLPluralRule => {
  const known = pluralRules.get(language);
  if (known !== undefined) return known.select(count);
  const created = new Intl.PluralRules(language);
  pluralRules.set(language, created);
  return created.select(count);
};

/**
 * Une phrase du catalogue des invitations qui s'accorde au nombre : la forme de
 * la catégorie CLDR du nombre dans la langue (`Intl.PluralRules`), sinon
 * `.other`. `{count}` reçoit le nombre formaté dans la langue.
 */
export function translateInvitePlural(language: InterfaceLanguage, base: InvitePluralBase, count: number): string {
  const shown = new Intl.NumberFormat(language).format(count);
  const form = formOf(language, `${base}.${pluralCategory(language, count)}`);
  return form === undefined ? translateInvite(language, `${base}.other`, { count: shown }) : form.replace(/\{count\}/gu, shown);
}

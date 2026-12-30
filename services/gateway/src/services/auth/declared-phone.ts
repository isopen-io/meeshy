/**
 * LE NUMÉRO TEL QU'UNE PERSONNE LE SAISIT (#26845).
 *
 * L'inscription et la reprise d'un numéro lisent la même saisie : elles en tirent
 * le même numéro. Sans pays déclaré, c'est celui d'où part la requête, puis la
 * France, qui remplace aussi un pays sans numérotation propre (l'Antarctique). Un
 * numéro écrit avec son indicatif (`+32…`) ne dépend d'aucun des trois ; sans
 * indicatif, un pays DÉCLARÉ ne se remplace jamais.
 *
 * @module services/auth/declared-phone
 */

import { isSupportedCountry } from 'libphonenumber-js';
import { normalizePhoneWithCountry } from '../../utils/normalize';
import type { RequestContext } from '../GeoIPService';

export const DEFAULT_PHONE_COUNTRY = 'FR';

export type DeclaredPhone = { readonly phoneNumber: string; readonly phoneCountryCode: string };

const readableCountry = (country?: string | null): string | null => {
  const code = country?.toUpperCase();
  return code && isSupportedCountry(code) ? code : null;
};

/** `null` quand la saisie n'est pas un numéro valide. */
export function readDeclaredPhone(
  typed: { readonly phoneNumber: string; readonly phoneCountryCode?: string | null },
  requestContext?: Pick<RequestContext, 'geoData'>,
): DeclaredPhone | null {
  const declared = readableCountry(typed.phoneCountryCode);
  if (typed.phoneCountryCode && !declared && !typed.phoneNumber.trim().startsWith('+')) return null;

  const country = declared ?? readableCountry(requestContext?.geoData?.country) ?? DEFAULT_PHONE_COUNTRY;
  const phone = normalizePhoneWithCountry(typed.phoneNumber, country);
  return phone?.isValid ? { phoneNumber: phone.phoneNumber, phoneCountryCode: phone.countryCode } : null;
}

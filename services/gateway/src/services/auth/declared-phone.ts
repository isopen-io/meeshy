/**
 * LE NUMÉRO TEL QU'UNE PERSONNE LE SAISIT (#26845).
 *
 * L'inscription et la reprise d'un numéro lisent la même saisie : elles en tirent
 * le même numéro. Sans pays déclaré, c'est celui d'où part la requête, puis la
 * France. Un numéro écrit avec son indicatif (`+32…`) ne dépend d'aucun des trois.
 *
 * @module services/auth/declared-phone
 */

import { normalizePhoneWithCountry } from '../../utils/normalize';
import type { RequestContext } from '../GeoIPService';

export const DEFAULT_PHONE_COUNTRY = 'FR';

export type DeclaredPhone = { readonly phoneNumber: string; readonly phoneCountryCode: string };

/** `null` quand la saisie n'est pas un numéro valide. */
export function readDeclaredPhone(
  typed: { readonly phoneNumber: string; readonly phoneCountryCode?: string | null },
  requestContext?: Pick<RequestContext, 'geoData'>,
): DeclaredPhone | null {
  const country = typed.phoneCountryCode || requestContext?.geoData?.country || DEFAULT_PHONE_COUNTRY;
  const phone = normalizePhoneWithCountry(typed.phoneNumber, country);
  return phone?.isValid ? { phoneNumber: phone.phoneNumber, phoneCountryCode: phone.countryCode } : null;
}

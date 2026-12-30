import { createHash } from 'crypto';
import { normalizePhoneNumber, validatePhoneNumber } from './normalize';

/**
 * CE QU'UN IDENTIFIANT DE CONNEXION DÉSIGNE, quelle que soit sa forme d'écriture.
 *
 * La connexion cherche le compte avec ceci, et son limiteur compte avec ceci :
 * une seule lecture, pour qu'un compte n'ait qu'un compteur.
 */
export type LoginIdentifier = {
  /** Le pseudo ou l'adresse, sans espaces de bord, en minuscules. */
  readonly text: string;
  /** Le numéro en E.164, ou `null` : une chaîne vide désignerait un compte au numéro vide. */
  readonly phoneNumber: string | null;
};

export const readLoginIdentifier = (raw: string): LoginIdentifier => ({
  text: raw.trim().toLowerCase(),
  phoneNumber: normalizePhoneNumber(raw) || null,
});

/** La connexion y lirait-elle un vrai numéro, de ceux qu'un compte peut vérifier ? */
export const readsAsPhoneNumber = (raw: string): boolean => {
  const { phoneNumber } = readLoginIdentifier(raw);
  return phoneNumber !== null && validatePhoneNumber(phoneNumber);
};

/**
 * La clé d'un compteur : l'identifiant ENTIER, haché — ni une adresse ni un
 * numéro ne se lit dans Redis. Le passage par les majuscules plie les lettres
 * que la base tient pour égales (`ſ` et `s`).
 */
export const loginIdentifierKey = (raw: string): string => {
  const { text, phoneNumber } = readLoginIdentifier(raw);
  return createHash('sha256').update(`login-identifier|${phoneNumber ?? text.toUpperCase().toLowerCase()}`).digest('hex');
};

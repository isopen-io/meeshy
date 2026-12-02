import { authorAccentColor } from '@meeshy/shared/utils/conversation-colors';

import type { InterfaceLanguage } from '@/lib/interface-language';
import { flagOf } from '@/lib/links/invitation-view';

/**
 * **CE QU'UNE CARTE DE PERSONNE MONTRE AUTOUR DE SON NOM** (#21354) — l'accent
 * qui teinte son verre, ses langues, son pays. Lecture pure : une donnée
 * absente ne peint rien, et rien ne se fabrique.
 */

/**
 * L'accent SERVI avec la personne, sinon celui que son profil calcule
 * (`authorAccentColor`, l'identifiant d'abord) : la carte et la fiche qu'elle
 * ouvre portent la même couleur.
 */
export const personAccentOf = ({ id, name, served }: { readonly id: string; readonly name: string; readonly served?: string | null | undefined }): string =>
  served ?? authorAccentColor(id, name);

export const LANGUAGE_MARKS_SHOWN = 2;

const baseOf = (code: string): string => code.trim().toLowerCase().split(/[-_]/)[0] ?? '';

/** Les langues à montrer en puces (deux au plus) et celles que « +n » résume. */
export function languageMarksOf(languages: readonly string[]): { readonly shown: readonly string[]; readonly hidden: readonly string[] } {
  const bases = [...new Set(languages.map(baseOf).filter((code) => /^[a-z]{2,3}$/.test(code)))];
  return { shown: bases.slice(0, LANGUAGE_MARKS_SHOWN), hidden: bases.slice(LANGUAGE_MARKS_SHOWN) };
}

export type CountryMark = { readonly code: string; readonly flag: string; readonly name: string };

/**
 * Le drapeau d'un pays SERVI et son nom dans la langue de l'interface. La
 * passerelle ne sert le pays que s'il diffère de celui du lecteur : servi, il
 * se montre.
 */
export function countryMarkOf(countryCode: string | null | undefined, language: InterfaceLanguage): CountryMark | null {
  if (countryCode === null || countryCode === undefined) return null;
  const flag = flagOf(countryCode);
  if (flag === null) return null;
  const code = countryCode.trim().toUpperCase();
  try {
    return { code, flag, name: new Intl.DisplayNames([language], { type: 'region' }).of(code) ?? code };
  } catch {
    return { code, flag, name: code };
  }
}

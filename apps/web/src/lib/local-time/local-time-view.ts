import { timeZoneOffsetMinutes, timeZonesDiffer } from '@meeshy/shared/utils/local-time';

import { translateLocalTime } from '@/lib/i18n-local-time-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

/**
 * **CE QUE L'HEURE LOCALE D'UN AMI DIT** (#18739, TEL-03) — lois pures. Elle ne se montre que quand son décalage
 * diffère du mien À L'INSTANT : `timeZonesDiffer` de `@meeshy/shared/utils/local-time`, la même règle sur les trois
 * clients, consommée ici et jamais réécrite. L'heure se dit dans la langue du lecteur, à la minute près ; la ville
 * d'une annonce est le dernier segment de l'identifiant IANA (`America/New_York` → « New York »). Le catalogue est
 * chargé par l'appelant (`useLocalTimeCatalog`).
 */

/** L'isolement Unicode d'un fragment de gauche à droite (`UTC+9`) dans une phrase arabe : ses signes ne se retournent pas. */
const isolated = (text: string): string => `⁦${text}⁩`;

/** Le fuseau à montrer : le sien quand il diffère du mien maintenant, sinon `null` (même heure, ou l'un illisible). */
export function shownLocalTimeZone({ mine, theirs, now }: { readonly mine: string | null; readonly theirs: string | null; readonly now: number }): string | null {
  return mine !== null && theirs !== null && timeZonesDiffer(mine, theirs, new Date(now)) ? theirs : null;
}

export const localTimeCity = (timeZone: string): string => (timeZone.split('/').at(-1) ?? timeZone).replaceAll('_', ' ');

export function utcOffsetLabel(minutes: number): string {
  if (minutes === 0) return 'UTC';
  const sign = minutes > 0 ? '+' : '-';
  const hours = Math.floor(Math.abs(minutes) / 60);
  const rest = Math.abs(minutes) % 60;
  return `UTC${sign}${hours}${rest === 0 ? '' : `:${String(rest).padStart(2, '0')}`}`;
}

const clockText = (language: InterfaceLanguage, timeZone: string, now: number): string =>
  new Intl.DateTimeFormat(language, { hour: 'numeric', minute: '2-digit', timeZone }).format(now);

/** L'en-tête d'un direct : « Il est 3:10 chez Awa ». */
export function localTimeHeadline(language: InterfaceLanguage, { name, timeZone, now }: { readonly name: string; readonly timeZone: string; readonly now: number }): string {
  return translateLocalTime(language, 'localTime.headline', { time: clockText(language, timeZone, now), name });
}

/** La fiche et le profil : « 3:10 (UTC+9) ». */
export function localTimeDetail(language: InterfaceLanguage, { timeZone, now }: { readonly timeZone: string; readonly now: number }): string {
  const offset = timeZoneOffsetMinutes(timeZone, new Date(now)) ?? 0;
  return translateLocalTime(language, 'localTime.detail.value', { time: clockText(language, timeZone, now), offset: isolated(utcOffsetLabel(offset)) });
}

/** L'annonce de la pastille : « Awa est maintenant à l'heure de Tokyo ». */
export function localTimeAnnouncementText(language: InterfaceLanguage, { name, timeZone }: { readonly name: string | null; readonly timeZone: string }): string {
  const city = localTimeCity(timeZone);
  return name === null ? translateLocalTime(language, 'localTime.announce.changedSomeone', { city }) : translateLocalTime(language, 'localTime.announce.changed', { name, city });
}

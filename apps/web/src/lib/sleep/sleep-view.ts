import type { SleepAnnouncement, SleepState } from '@meeshy/shared/types/sleep';

import { translateSleep } from '@/lib/i18n-sleep-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

/**
 * **CE QUE LE SOMMEIL DIT** (#18740, TEL-04) — lois pures. Le début servi est déjà arrondi à 5 minutes par la
 * passerelle ; ce module ne fait que le NOMMER, à l'horloge et au format de la LOCALE du lecteur : « Dort depuis
 * 23:40 », « Réveillé·e depuis 7:05 ». L'heure seule suffit : un état ne vit pas plus de 16 h. L'annonce du réveil
 * est NEUTRE (« Awa : réveil à 7:05 »), jamais genrée. Le catalogue est chargé par l'appelant (`useSleepCatalog`).
 */

/** `timeZone` absent : le fuseau du lecteur. Un témoin l'épingle pour ne pas dépendre du poste. */
export type SleepClockOptions = { readonly timeZone?: string };

export function sleepClockText(language: InterfaceLanguage, at: string, { timeZone }: SleepClockOptions = {}): string {
  return new Intl.DateTimeFormat(language, { hour: 'numeric', minute: '2-digit', ...(timeZone === undefined ? {} : { timeZone }) }).format(Date.parse(at));
}

export function sleepHeadline(state: Pick<SleepState, 'state' | 'since'>, language: InterfaceLanguage, clock: SleepClockOptions = {}): string {
  const time = sleepClockText(language, state.since, clock);
  return translateSleep(language, state.state === 'asleep' ? 'sleep.detail.asleep' : 'sleep.detail.awake', { time });
}

/** La phrase de la pastille : « Awa : réveil à 7:05 » ; sans nom connu, « Une personne proche : réveil à 7:05 ». */
export function sleepAnnouncementText(
  language: InterfaceLanguage,
  { name, announcement, timeZone }: { readonly name: string | null; readonly announcement: SleepAnnouncement } & SleepClockOptions,
): string {
  const time = sleepClockText(language, announcement.at, timeZone === undefined ? {} : { timeZone });
  return name === null ? translateSleep(language, 'sleep.announce.wokeSomeone', { time }) : translateSleep(language, 'sleep.announce.woke', { name, time });
}

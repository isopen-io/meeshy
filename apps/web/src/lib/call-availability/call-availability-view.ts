import type { CallAvailabilityDuration, CallAvailabilityState } from '@meeshy/shared/types/call-availability';
import { RELATION_LEVELS } from '@meeshy/shared/types/relation';
import { timeZoneOffsetMinutes } from '@meeshy/shared/utils/local-time';

import type { MyCallAvailability } from '@/lib/api/call-availability';
import { translateCallAvailability } from '@/lib/i18n-call-availability-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

/**
 * **CE QUE « DISPO POUR UN APPEL » DIT** (#18743, TEL-07) — lois pures. La fin servie est déjà arrondie à la minute
 * supérieure par la passerelle ; ce module la NOMME à l'horloge et au format de la LOCALE du lecteur (« jusqu'à 18:30 »),
 * fait tomber mon statut à sa fin (l'expiration n'émet rien), compose la pose OPTIMISTE selon la loi de la passerelle
 * (`callAvailabilityEndsAt` : une heure, ou minuit local sans dépasser 12 h) et dit à quel palier le réglage par personne
 * s'offre. La loi est REJOUÉE ici, pas importée : `@meeshy/shared/utils/call-availability` traîne zod jusqu'au bundle
 * (`no-classic-zod.test.ts`) ; la fin servie par la passerelle remplace celle-ci dès l'accusé. Aucune formulation genrée. Le catalogue est chargé par l'appelant.
 */

/** `timeZone` absent : le fuseau du lecteur. Un témoin l'épingle pour ne pas dépendre du poste. */
export type UntilClockOptions = { readonly timeZone?: string };

const MINUTE_MS = 60_000;

export function untilClockText(language: InterfaceLanguage, until: string, { timeZone }: UntilClockOptions = {}): string {
  return new Intl.DateTimeFormat(language, { hour: '2-digit', minute: '2-digit', ...(timeZone === undefined ? {} : { timeZone }) }).format(Date.parse(until));
}

export function callAvailabilityHeadline(state: Pick<CallAvailabilityState, 'until'>, language: InterfaceLanguage, clock: UntilClockOptions = {}): string {
  return translateCallAvailability(language, 'callAvailability.until', { time: untilClockText(language, state.until, clock) });
}

export function myCallAvailabilityText(mine: MyCallAvailability, language: InterfaceLanguage, clock: UntilClockOptions = {}): string {
  return translateCallAvailability(language, 'callAvailability.mine', { time: untilClockText(language, mine.until, clock) });
}

export const liveMyCallAvailability = (mine: MyCallAvailability | null | undefined, now: number): MyCallAvailability | null =>
  mine === null || mine === undefined || Date.parse(mine.until) <= now ? null : mine;

const HOUR_MINUTES = 60;
const EVENING_MAX_MINUTES = 720;

const offsetMs = (timeZone: string, at: number): number => (timeZoneOffsetMinutes(timeZone, new Date(at)) ?? 0) * MINUTE_MS;

const localDay = (timeZone: string, at: number): string => new Date(at + offsetMs(timeZone, at)).toISOString().slice(0, 10);

/** Le premier instant du lendemain local ; quand le passage à l'heure d'été saute minuit, l'instant du saut. */
function localMidnightAfter(timeZone: string, now: number): number {
  const today = localDay(timeZone, now);
  const local = new Date(now + offsetMs(timeZone, now));
  const guess = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + 1);
  const first = guess - offsetMs(timeZone, guess);
  const candidates = [first, guess - offsetMs(timeZone, first)].sort((a, b) => a - b);
  return candidates.find((at) => localDay(timeZone, at) !== today) ?? Math.max(...candidates);
}

function optimisticEnd({ duration, timeZone, now }: { readonly duration: CallAvailabilityDuration; readonly timeZone: string; readonly now: number }): number {
  if (duration === 'hour') return now + HOUR_MINUTES * MINUTE_MS;
  return Math.min(localMidnightAfter(timeZone, now), now + EVENING_MAX_MINUTES * MINUTE_MS);
}

/** « Ce soir » n'est proposé que s'il finit vraiment à minuit local (miroir de `callAvailabilityEveningOffered`, #21597). */
export const eveningOffered = ({ timeZone, now }: { readonly timeZone: string; readonly now: number }): boolean =>
  localMidnightAfter(timeZone, now) - now <= EVENING_MAX_MINUTES * MINUTE_MS;

/** Le statut affiché avant l'accusé ; celui que la passerelle sert le remplace aussitôt. */
export function optimisticCallAvailability(params: { readonly duration: CallAvailabilityDuration; readonly timeZone: string; readonly now: number }): MyCallAvailability {
  return {
    since: new Date(Math.floor(params.now / MINUTE_MS) * MINUTE_MS).toISOString(),
    until: new Date(optimisticEnd(params)).toISOString(),
  };
}

/** La phrase de la pastille : « Awa est dispo pour un appel » ; sans nom connu, « Un Ami est dispo pour un appel ». */
export function callAvailabilityAnnouncementText(language: InterfaceLanguage, { name }: { readonly name: string | null }): string {
  return name === null
    ? translateCallAvailability(language, 'callAvailability.announceSomeone')
    : translateCallAvailability(language, 'callAvailability.announce', { name });
}

const FRIEND_RANK = RELATION_LEVELS.indexOf('FRIEND');

/** Le réglage « Lui montrer… » s'offre dès Ami (`presence.callAvailability`) : le lien RÉEL, jamais un privilège d'équipe. */
export const callAvailabilityOfferedAt = (level: string | null | undefined): boolean => {
  const rank = RELATION_LEVELS.findIndex((candidate) => candidate === level);
  return rank >= FRIEND_RANK;
};

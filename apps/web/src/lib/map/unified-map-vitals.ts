import type { ActivityState } from '@meeshy/shared/types/activity';
import type { CallAvailabilityState } from '@meeshy/shared/types/call-availability';
import type { RelationLevel } from '@meeshy/shared/types/relation';
import type { UnwellState } from '@meeshy/shared/types/unwell';
import type { UserPresenceStatus } from '@meeshy/shared/utils/user-presence';

import { callAvailabilityHeadline, untilClockText } from '@/lib/call-availability/call-availability-view';
import { translateCircles } from '@/lib/i18n-circles-catalog';
import { translateSteps } from '@/lib/i18n-steps-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { lastSeenLabel } from '@/lib/profile/presence-line';
import { whereStampOf, whereStampText } from '@/lib/shared-locations/where-stamp';
import { isStepsStateShown } from '@/lib/steps/steps-view';
import { unwellHeadline } from '@/lib/unwell/unwell-view';
import { localSinceText } from '@/lib/view/local-since';

import { circleOpens } from './unified-map-rules';

/**
 * **CE QUE VIT UNE PERSONNE, SUR SA PLAQUE** (#25271, iso `UnifiedMapCardVitals` d'iOS #25267) — une ligne sous « où ·
 * quand » : le malaise d'abord, puis la disponibilité pour un appel, les pas du jour et la dernière présence, chacun
 * un glyphe et une valeur courte. Lois pures, sans réseau : l'hôte remet ce que ses caches tiennent TEL QUE SERVI, et
 * ce module juge à l'instant, sous la loi d'accès du cercle servi (`RELATION_FEATURE_MIN_LEVEL`) — ni ce que le cercle
 * ferme (même resté en cache), ni ce qui est échu, ni zéro pas.
 *
 * « Vu il y a … » ne se dit que d'une date SERVIE (la passerelle la retient à un Ami, #13928 : la plaque ne fabrique
 * rien) et jamais à côté du point vert. Le lecteur d'écran entend les phrases entières que le reste de l'app dit déjà
 * (en-tête d'un direct, fiche d'un ami). Les catalogues (cercles, malaise, dispo, pas, interface) sont chargés par
 * l'appelant.
 */

export type CardVital =
  | { readonly kind: 'unwell'; readonly since: string }
  | { readonly kind: 'callAvailable'; readonly until: string }
  | { readonly kind: 'steps'; readonly count: number }
  | { readonly kind: 'lastSeen'; readonly at: string };

export type CardVitalKind = CardVital['kind'];

/** Ce que l'hôte tient de SERVI sur la vie d'une personne ; un champ absent n'a rien à dire. */
export type ServedVitals = {
  readonly unwell?: Pick<UnwellState, 'since' | 'expiresAt'> | null;
  readonly callAvailability?: Pick<CallAvailabilityState, 'until'> | null;
  readonly activity?: Pick<ActivityState, 'steps' | 'expiresAt'> | null;
  readonly presence?: UserPresenceStatus | undefined;
  readonly lastActiveAt?: string | null;
};

const before = (instant: string, now: number): boolean => {
  const at = Date.parse(instant);
  return Number.isFinite(at) && at > now;
};

const unwellOf = ({ circle, served, now }: VitalsInput): CardVital | null => {
  const state = served.unwell;
  if (state === null || state === undefined || !circleOpens(circle, 'health.unwell') || !before(state.expiresAt, now)) return null;
  return { kind: 'unwell', since: state.since };
};

const callOf = ({ circle, served, now }: VitalsInput): CardVital | null => {
  const state = served.callAvailability;
  if (state === null || state === undefined || !circleOpens(circle, 'presence.callAvailability') || !before(state.until, now)) return null;
  return { kind: 'callAvailable', until: state.until };
};

const stepsOf = ({ circle, served, now }: VitalsInput): CardVital | null => {
  const state = served.activity;
  if (state === null || state === undefined || !circleOpens(circle, 'health.activity') || state.steps <= 0 || !isStepsStateShown(state, now)) return null;
  return { kind: 'steps', count: state.steps };
};

const lastSeenOf = ({ served, now }: VitalsInput): CardVital | null => {
  const at = served.lastActiveAt;
  if (at === null || at === undefined || served.presence === 'online') return null;
  const seen = Date.parse(at);
  return Number.isFinite(seen) && seen <= now ? { kind: 'lastSeen', at } : null;
};

type VitalsInput = { readonly circle: RelationLevel | undefined; readonly served: ServedVitals; readonly now: number };

/** Les signaux à montrer maintenant, dans leur ordre : malaise, dispo pour un appel, pas du jour, dernière présence. */
export function shownVitals(input: VitalsInput): readonly CardVital[] {
  return [unwellOf(input), callOf(input), stepsOf(input), lastSeenOf(input)].filter((vital): vital is CardVital => vital !== null);
}

type VitalWords = { readonly language: InterfaceLanguage; readonly vital: CardVital; readonly now: number; readonly timeZone?: string };

const stepsFigure = (language: InterfaceLanguage, count: number): string => new Intl.NumberFormat(language).format(count);

const zoned = (timeZone: string | undefined) => (timeZone === undefined ? {} : { timeZone });

/** La valeur courte posée après son glyphe : « depuis 14:10 », « jusqu'à 18:30 », « 6 400 pas », « il y a 12 min ». */
export function vitalShown({ language, vital, now, timeZone }: VitalWords): string {
  if (vital.kind === 'unwell') return translateCircles(language, 'map.card.vital.unwellSince', { time: localSinceText(language, vital.since, { now, ...zoned(timeZone) }) });
  if (vital.kind === 'callAvailable') return translateCircles(language, 'map.card.vital.callUntil', { time: untilClockText(language, vital.until, zoned(timeZone)) });
  if (vital.kind === 'steps') return translateCircles(language, 'map.card.vital.steps', { steps: stepsFigure(language, vital.count) });
  const stamp = whereStampOf(vital.at, now);
  return stamp === null ? '' : whereStampText(language, stamp, now);
}

/** La phrase entière, celle que l'écran ne montre pas mais que le lecteur d'écran dit — la même qu'ailleurs dans l'app. */
export function vitalSpoken({ language, vital, now, timeZone }: VitalWords): string {
  if (vital.kind === 'unwell') return unwellHeadline(vital, language, { now, ...zoned(timeZone) });
  if (vital.kind === 'callAvailable') return callAvailabilityHeadline(vital, language, zoned(timeZone));
  if (vital.kind === 'steps') return translateSteps(language, 'steps.today', { steps: stepsFigure(language, vital.count) });
  return lastSeenLabel(new Date(vital.at), new Date(now), language);
}

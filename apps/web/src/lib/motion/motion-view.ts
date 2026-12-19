import type { MotionMode, MotionState } from '@meeshy/shared/types/motion';

import { translateMotion, type MotionCatalogKey } from '@/lib/i18n-motion-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { localSinceText, type ClockOptions } from '@/lib/view/local-since';

/**
 * **CE QUE LE MODE DE DÉPLACEMENT DIT** (#18742, TEL-06 ; ACT-02 #18754) — lois pures, sans horloge propre.
 *
 * LA RÈGLE, la même sur les trois clients : tant que le mode dure depuis moins d'une heure, la DURÉE en minutes
 * (« À pied depuis 10 min », jamais « 0 min ») ; dès une heure, EN MOUVEMENT, la durée en heures et minutes (« En
 * voiture depuis 1 h 20 min ») ; dès une heure, IMMOBILE, l'HEURE du début à l'horloge et au format de la LOCALE du
 * lecteur (`localSinceText`, comme « en appel » : « Immobile depuis 14:05 », le jour ou la date en plus s'il n'est
 * pas aujourd'hui). Le début servi est déjà arrondi à la minute par la passerelle.
 *
 * « Peut-être au volant » (ACT-02) vit à part, dans `maybe-driving.ts` : le geste d'appel le lit sans tirer ce
 * catalogue.
 */

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

const MINUTES_KEY: Readonly<Record<MotionMode, MotionCatalogKey & `${string}.minutes`>> = {
  walking: 'motion.walking.minutes',
  cycling: 'motion.cycling.minutes',
  automotive: 'motion.automotive.minutes',
  transit: 'motion.transit.minutes',
  stationary: 'motion.stationary.minutes',
};

type MovingMode = Exclude<MotionMode, 'stationary'>;

const HOURS_KEY: Readonly<Record<MovingMode, MotionCatalogKey & `${string}.hours`>> = {
  walking: 'motion.walking.hours',
  cycling: 'motion.cycling.hours',
  automotive: 'motion.automotive.hours',
  transit: 'motion.transit.hours',
};

export function motionHeadline(state: Pick<MotionState, 'mode' | 'since'>, language: InterfaceLanguage, clock: ClockOptions): string {
  const elapsed = clock.now - Date.parse(state.since);
  if (elapsed < HOUR_MS) return translateMotion(language, MINUTES_KEY[state.mode], { count: String(Math.max(1, Math.floor(elapsed / MINUTE_MS))) });
  if (state.mode === 'stationary') return translateMotion(language, 'motion.stationary.time', { time: localSinceText(language, state.since, clock) });
  const minutes = Math.floor(elapsed / MINUTE_MS);
  return translateMotion(language, HOURS_KEY[state.mode], { hours: String(Math.floor(minutes / 60)), minutes: String(minutes % 60) });
}

import type { SharedLocationServedArrival } from '@meeshy/shared/types/shared-location';

import { translateCircles } from '@/lib/i18n-circles-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { formatDistance } from '@/lib/map/publications';

import { remainingWords } from './position-card';

/**
 * **DANS COMBIEN DE TEMPS UN PROCHE ARRIVE** (#24711, suite web de #24706) — seulement ce que la passerelle SERT :
 * `arrival` n'arrive qu'au lecteur en précision exacte, calculé sur l'appareil de l'émetteur vers une destination qui
 * ne voyage jamais. Le web ne calcule rien : il compte les minutes jusqu'à `arrivesAt` et dit les mètres servis.
 *
 * Comme le déplacement (`shownMotion`), l'heure d'arrivée ne vaut que portée par une position FRAÎCHE : une position
 * vieille de plus de cinq minutes dirait une heure que plus rien ne confirme. L'heure passée se dit « Arrive », jamais
 * un temps négatif. Aucune notification n'est simulée : la fiche et l'épingle le disent, c'est tout.
 */

const ARRIVAL_FRESH_MS = 5 * 60_000;

export type ShownArrival = { readonly minutes: number; readonly meters: number };

export function shownArrival({ arrival, updatedAt, now }: { readonly arrival: SharedLocationServedArrival | undefined; readonly updatedAt: string; readonly now: number }): ShownArrival | null {
  if (arrival === undefined) return null;
  const at = Date.parse(updatedAt);
  const arrivesAt = Date.parse(arrival.arrivesAt);
  if (!Number.isFinite(at) || !Number.isFinite(arrivesAt) || now - at >= ARRIVAL_FRESH_MS) return null;
  return { minutes: Math.max(0, Math.ceil((arrivesAt - now) / 60_000)), meters: arrival.remainingMeters };
}

/** `text` pour la fiche et le lecteur d'écran (« Arrive dans 12 min · 2,4 km ») ; `caption`, la pastille courte de l'épingle. */
export function arrivalWords(language: InterfaceLanguage, shown: ShownArrival): { readonly text: string; readonly caption: string } {
  const distance = formatDistance(language, shown.meters);
  if (shown.minutes === 0) return { text: translateCircles(language, 'map.arrival.now', { distance }), caption: translateCircles(language, 'map.arrival.nowShort') };
  const time = remainingWords(language, shown.minutes);
  return { text: translateCircles(language, 'map.arrival.in', { time, distance }), caption: time };
}

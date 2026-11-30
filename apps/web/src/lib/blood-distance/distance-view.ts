import type { BloodDistanceValue } from '@meeshy/shared/types/blood-distance';

import { translateDistance } from '@/lib/i18n-distance-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

/**
 * **CE QUE LA DISTANCE D'UN SANG DIT** (#18752, PRX-01) — lois pures, sans horloge ni réseau.
 *
 * LA RÈGLE, la même sur les trois clients : `near` se dit « tout près », sans chiffre ; `meters` en mètres entiers
 * (« à 400 m ») ; `km` au dixième sous 10 km (« à 3,2 km », « à 2 km » sans « ,0 ») et en kilomètres entiers au-delà
 * (« à 12 km »). Le nombre et l'unité suivent la LOCALE du lecteur (`Intl.NumberFormat`, virgule décimale en
 * français, point en anglais). Les mètres servis sont DÉJÀ arrondis par la passerelle : rien ne se recalcule ici.
 *
 * La forme lue (`bloodDistanceSpoken`) nomme l'unité en toutes lettres : « Awa est à 3,2 kilomètres ».
 */

const TEN_KILOMETERS = 10_000;

type UnitDisplay = 'short' | 'long';

const format = (language: InterfaceLanguage, unit: 'meter' | 'kilometer', value: number, digits: number, unitDisplay: UnitDisplay): string =>
  new Intl.NumberFormat(language, { style: 'unit', unit, unitDisplay, maximumFractionDigits: digits }).format(value);

/** Le nombre et son unité, ou `null` pour « tout près ». */
export function distanceFigure(distance: BloodDistanceValue, language: InterfaceLanguage, unitDisplay: UnitDisplay): string | null {
  if (distance.bucket === 'near') return null;
  if (distance.bucket === 'meters') return format(language, 'meter', Math.round(distance.meters), 0, unitDisplay);
  const kilometers = distance.meters / 1000;
  return distance.meters < TEN_KILOMETERS ? format(language, 'kilometer', kilometers, 1, unitDisplay) : format(language, 'kilometer', Math.round(kilometers), 0, unitDisplay);
}

/** « à 3,2 km », « à 400 m », « tout près » — l'en-tête d'un direct, la fiche et le profil. */
export function bloodDistanceText(distance: BloodDistanceValue, language: InterfaceLanguage): string {
  const figure = distanceFigure(distance, language, 'short');
  return figure === null ? translateDistance(language, 'distance.near') : translateDistance(language, 'distance.at', { distance: figure });
}

/** « Awa est à 3,2 kilomètres », « Awa est tout près » — le libellé d'un lecteur d'écran. */
export function bloodDistanceSpoken(name: string, distance: BloodDistanceValue, language: InterfaceLanguage): string {
  const figure = distanceFigure(distance, language, 'long');
  return figure === null ? translateDistance(language, 'distance.spokenNear', { name }) : translateDistance(language, 'distance.spoken', { name, distance: figure });
}

import type { InterfaceLanguage } from '@/lib/interface-language';

/**
 * **CE QUE L'APERÇU D'UN AMI ÉCRIT** (#22495, B1, iso `FriendPreviewFacts` iOS) — lois pures, sans DOM ni horloge.
 *
 * - **Les pastilles**, dans l'ordre d'iOS : la distance (un Sang qui la partage), la batterie (« 18 % », le pourcentage
 *   de la langue, comme `UnifiedMapPeopleCopy.battery`), l'écoute (« 🎵 Écoute de la musique »). Chacune seulement si
 *   sa donnée est servie ; le dessin (badge contour du kit, 28) et les glyphes sont l'affaire du composant.
 * - **La ligne** « cercle · précision · fraîcheur » (iOS `whereAndWhen` : le lieu, sinon la précision servie, puis la
 *   fraîcheur) : le web ne reçoit pas de nom de lieu, il écrit donc la précision du partage (« À un quartier près »).
 * - **La fraîcheur** de sa position partagée : « il y a 4 min », forme courte de la langue ; « maintenant » sous la
 *   minute. Une date illisible ne s'écrit pas.
 */

export type FriendPreviewPillKey = 'distance' | 'battery' | 'listening';

export type FriendPreviewPill = { readonly key: FriendPreviewPillKey; readonly text: string };

export function friendPreviewPillsOf(params: {
  readonly language: InterfaceLanguage;
  readonly distance: string | null;
  readonly batteryLevel: number | undefined;
  readonly listening: { readonly glyph: string; readonly text: string } | undefined;
}): readonly FriendPreviewPill[] {
  const pills: FriendPreviewPill[] = [];
  if (params.distance !== null && params.distance !== '') pills.push({ key: 'distance', text: params.distance });
  if (params.batteryLevel !== undefined && Number.isFinite(params.batteryLevel)) {
    const ratio = Math.min(100, Math.max(0, Math.round(params.batteryLevel))) / 100;
    pills.push({ key: 'battery', text: new Intl.NumberFormat(params.language, { style: 'percent', maximumFractionDigits: 0 }).format(ratio) });
  }
  if (params.listening !== undefined) pills.push({ key: 'listening', text: `${params.listening.glyph} ${params.listening.text}` });
  return pills;
}

/** « il y a 4 min » : la fraîcheur d'une position servie, dans la langue du lecteur ; `null` sur une date illisible. */
export function previewFreshnessOf(language: InterfaceLanguage, at: number, now: number): string | null {
  if (!Number.isFinite(at)) return null;
  const minutes = Math.max(0, Math.round((now - at) / 60_000));
  const format = new Intl.RelativeTimeFormat(language, { numeric: 'auto', style: 'short' });
  /* « maintenant », « now », « jetzt » : la seconde zéro de la langue, plutôt que « cette minute-ci ». */
  if (minutes < 1) return format.format(0, 'second');
  return minutes < 60 ? format.format(-minutes, 'minute') : format.format(-Math.round(minutes / 60), 'hour');
}

/** « Proche · À un quartier près · il y a 4 min » : chaque morceau seulement s'il est servi (et déjà traduit). */
export function previewLineOf(parts: { readonly circle: string | null; readonly place: string | null; readonly freshness: string | null }): string | null {
  const line = [parts.circle, parts.place, parts.freshness].filter((part): part is string => part !== null && part !== '').join(' · ');
  return line === '' ? null : line;
}

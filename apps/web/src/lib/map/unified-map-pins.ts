import { whereStampOf, type WhereStamp } from '@/lib/shared-locations/where-stamp';

/**
 * **L'ÂGE D'UNE ÉPINGLE HORS LIGNE** (#22712, miroir de `LocationMapPinsLayer.lastKnownStamp(of:isOffline:now:)` et de
 * `spoken(_:freshness:stamp:)` d'iOS). Hors ligne, l'appareil ne peut plus rien apprendre de neuf : chaque épingle
 * servie n'est que la dernière position connue, et elle dit depuis quand, aux seuils de `ProfileWhereStamp`
 * (`where-stamp.ts`). En ligne, rien de plus : on ne fait jamais passer du périmé pour du vivant, ni l'inverse.
 */

/** L'âge à dire sous l'épingle : seulement hors ligne, et seulement d'un instant lisible. */
export const lastKnownStamp = ({ offline, updatedAt, now }: { readonly offline: boolean; readonly updatedAt: string; readonly now: number }): WhereStamp | null =>
  offline ? whereStampOf(updatedAt, now) : null;

/** Ce que le lecteur d'écran dit d'une épingle : son nom, et hors ligne « dernière position connue » puis son âge. */
export function spokenPin({ label, lastKnown, stamp }: { readonly label: string; readonly lastKnown: string | null; readonly stamp: string | null }): string {
  if (lastKnown === null) return label;
  const said = `${label}, ${lastKnown}`;
  return stamp === null ? said : `${said} · ${stamp}`;
}

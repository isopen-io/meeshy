import { whereStampOf, type WhereStamp } from '@/lib/shared-locations/where-stamp';

/**
 * **L'ÂGE D'UNE ÉPINGLE** (#22712, #25271, miroir de `LocationMapPinsLayer.lastKnownStamp`, `ageStamp` et
 * `spoken(_:freshness:stamp:)` d'iOS). Hors ligne, l'appareil ne peut plus rien apprendre de neuf : chaque épingle
 * servie n'est que la dernière position connue, et elle dit depuis quand, aux seuils de `ProfileWhereStamp`
 * (`where-stamp.ts`). En ligne, une position qui n'est plus en direct (plus de deux minutes,
 * `LocationMapRules.liveFreshnessSeconds`) porte aussi son âge ; en direct, rien. On ne fait jamais passer du périmé
 * pour du vivant, ni l'inverse.
 */

/** En direct : mise à jour depuis moins de deux minutes (`LocationMapRules.liveFreshnessSeconds`). */
const LIVE_MS = 120_000;

/** L'âge à dire sous l'épingle hors ligne seulement, et seulement d'un instant lisible. */
export const lastKnownStamp = ({ offline, updatedAt, now }: { readonly offline: boolean; readonly updatedAt: string; readonly now: number }): WhereStamp | null =>
  offline ? whereStampOf(updatedAt, now) : null;

/** L'âge que l'épingle porte sous elle dès que sa position n'est plus en direct — en ligne comme hors ligne. */
export function ageStamp({ offline, updatedAt, now }: { readonly offline: boolean; readonly updatedAt: string; readonly now: number }): WhereStamp | null {
  if (offline) return whereStampOf(updatedAt, now);
  const at = Date.parse(updatedAt);
  return Number.isFinite(at) && now - at >= LIVE_MS ? whereStampOf(updatedAt, now) : null;
}

/**
 * Ce que le lecteur d'écran dit d'une épingle : son nom, puis l'âge d'une position posée ; hors ligne, « dernière
 * position connue » puis son âge.
 */
export function spokenPin({ label, lastKnown, stamp }: { readonly label: string; readonly lastKnown: string | null; readonly stamp: string | null }): string {
  if (lastKnown === null) return stamp === null ? label : `${label} · ${stamp}`;
  const said = `${label}, ${lastKnown}`;
  return stamp === null ? said : `${said} · ${stamp}`;
}

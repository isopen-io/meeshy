import { sharedLocationDistanceMeters } from '@/lib/shared-locations/shared-location-sending';

import type { ScreenPin, ScreenPoint } from './fan';
import type { GeoPoint } from './slippy';

/**
 * **AU-DELÀ DE 30 ÉPINGLES DE PERSONNES À L'ÉCRAN** (#22713, miroir de `LocationMapGrouping` d'iOS, planche de la
 * carte unifiée § technique) : les voisines se regroupent en une pastille comptée, par case d'écran de 72 px. La
 * personne choisie ne se regroupe jamais ; sous le seuil, rien ne change et l'éventail (`fan.ts`) écarte celles qui
 * partagent un point. Pur : des pixels d'écran et des points servis, aucun DOM.
 */

export const GROUPING_THRESHOLD = 30;
export const GROUP_CELL_PX = 72;
/** Sous cet écart, aucun rapprochement ne sépare le groupe : le toucher ouvre sa première personne. */
export const SPLITTABLE_SPREAD_METERS = 100;

export type PinGroup = { readonly ids: readonly string[]; readonly center: ScreenPoint };
export type PinGrouping = { readonly singles: readonly string[]; readonly groups: readonly PinGroup[] };

const byId = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0);
const cellOf = (pin: ScreenPin): string => `${Math.floor(pin.x / GROUP_CELL_PX)}:${Math.floor(pin.y / GROUP_CELL_PX)}`;

const centerOf = (members: readonly ScreenPin[]): ScreenPoint => ({
  x: members.reduce((sum, pin) => sum + pin.x, 0) / members.length,
  y: members.reduce((sum, pin) => sum + pin.y, 0) / members.length,
});

/** Les épingles à l'écran, regroupées par case au-delà du seuil ; `keepApart` (la personne choisie) reste seule. */
export function groupPins(pins: readonly ScreenPin[], keepApart: ReadonlySet<string>): PinGrouping {
  if (pins.length <= GROUPING_THRESHOLD) return { singles: pins.map((pin) => pin.id), groups: [] };
  const free = pins.filter((pin) => !keepApart.has(pin.id)).sort((left, right) => byId(left.id, right.id));
  const cells = [...new Set(free.map(cellOf))].map((cell) => free.filter((pin) => cellOf(pin) === cell));
  const groups = cells
    .filter((members) => members.length > 1)
    .map((members): PinGroup => ({ ids: members.map((pin) => pin.id), center: centerOf(members) }))
    .sort((left, right) => byId(left.ids[0] ?? '', right.ids[0] ?? ''));
  const grouped = new Set(groups.flatMap((group) => group.ids));
  return { singles: pins.map((pin) => pin.id).filter((id) => !grouped.has(id)), groups };
}

export type GroupTap = { readonly kind: 'zoom'; readonly ids: readonly string[] } | { readonly kind: 'select'; readonly id: string };

/** Toucher un groupe : la carte s'en rapproche, ou, s'il tient en un point, sa première personne s'ouvre. */
export function groupTap(members: readonly { readonly id: string; readonly point: GeoPoint }[]): GroupTap {
  const ids = members.map((member) => member.id).sort(byId);
  const spread = Math.max(0, ...members.flatMap((a) => members.map((b) => sharedLocationDistanceMeters(a.point, b.point))));
  const first = ids[0];
  if ((spread < SPLITTABLE_SPREAD_METERS || ids.length < 2) && first !== undefined) return { kind: 'select', id: first };
  return { kind: 'zoom', ids };
}

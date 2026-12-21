import type { RelationLevel } from '@meeshy/shared/types/relation';
import type { SharedLocationMotion, SharedLocationPrecision } from '@meeshy/shared/types/shared-location-constants';

import type { BringAvailabilityView } from '@/lib/bring/bring-api';

import type { GeoPoint } from './slippy';
import { circleOpens, resolveDistance } from './unified-map-rules';

/**
 * **LE RAIL ET LA RANGÉE DE FICHES DE LA CARTE UNIFIÉE** (#22652, miroir de `UnifiedMapRailModel`,
 * `UnifiedMapCardRow` et `UnifiedMapPersonCardModel` d'iOS), en règles pures : l'index des personnes, la géométrie de
 * la rangée, la fiche qui s'arrête au centre, le montage paresseux, et ce que la fiche a le droit de dire — jamais plus
 * que ce que la loi d'accès ouvre au cercle servi.
 */

export const RAIL_ME = 'unifiedMap.rail.me';

export type RailEntry = { readonly id: string; readonly kind: 'me' | 'person' | 'ended'; readonly selected: boolean };

/** Moi, puis les personnes dans l'ordre du rail, puis, estompés, ceux dont le partage vient de finir. */
export function railEntries({ rail, ended, selected }: { readonly rail: readonly string[]; readonly ended: readonly string[]; readonly selected: string | null }): readonly RailEntry[] {
  return [
    { id: RAIL_ME, kind: 'me', selected: false },
    ...rail.map((id): RailEntry => ({ id, kind: 'person', selected: id === selected })),
    ...ended.filter((id) => !rail.includes(id)).map((id): RailEntry => ({ id, kind: 'ended', selected: false })),
  ];
}

/** Le rail replié en poignée : le premier avatar et le nombre des autres. */
export const railHandle = (rail: readonly string[]): { readonly leadId: string | null; readonly others: number } => ({ leadId: rail[0] ?? null, others: Math.max(0, rail.length - 1) });

export type CardRowMetrics = { readonly cardWidth: number; readonly spacing: number; readonly inset: number };

const CARD_SPACING = 12;
/** Ce qui dépasse d'une voisine, de chaque côté. */
const CARD_PEEK = 28;
const CARD_MAX_WIDTH = 420;

/** Toutes de même largeur, centrées, les voisines dépassant des bords. */
export function cardRowMetrics(containerWidth: number): CardRowMetrics {
  const cardWidth = Math.min(CARD_MAX_WIDTH, Math.max(0, containerWidth - 2 * (CARD_PEEK + CARD_SPACING)));
  return { cardWidth, spacing: CARD_SPACING, inset: Math.max(0, (containerWidth - cardWidth) / 2) };
}

/** La fiche la plus proche du centre ; un rebond en bout de rangée reste sur la fiche du bout. `null` sans fiche. */
export function settledIndex({ scrolled, metrics, count }: { readonly scrolled: number; readonly metrics: CardRowMetrics; readonly count: number }): number | null {
  if (count <= 0) return null;
  const stride = metrics.cardWidth + metrics.spacing;
  if (stride <= 0 || !Number.isFinite(scrolled)) return 0;
  return Math.min(count - 1, Math.max(0, Math.round(scrolled / stride)));
}

const MOUNTED_NEIGHBORS = 1;

/** Les fiches montées : la centrée et ses voisines. Une personne choisie hors du rail (ou personne) : le début. */
export function mountedAround({ selected, rail }: { readonly selected: string | null; readonly rail: readonly string[] }): ReadonlySet<string> {
  if (rail.length === 0) return new Set();
  const found = selected === null ? -1 : rail.indexOf(selected);
  const center = found === -1 ? 0 : found;
  return new Set(rail.slice(Math.max(0, center - MOUNTED_NEIGHBORS), center + MOUNTED_NEIGHBORS + 1));
}

/** Un déplacement servi ne vaut que cinq minutes (`SharedLocationMotion.freshFor`). */
const MOTION_FRESH_MS = 5 * 60_000;

/** Un déplacement qui se dessine : immobile ne se dit pas. */
export type DrawnMotion = Exclude<SharedLocationMotion, 'stationary'>;

const isDrawn = (motion: SharedLocationMotion | undefined): motion is DrawnMotion => motion !== undefined && motion !== 'stationary';

/** Le mot de chaque déplacement dessiné, dans le catalogue des cercles : la fiche de la carte et la mini-carte du profil le disent pareil. */
export const SHOWN_MOTION_KEY = {
  walking: 'map.motion.walking',
  running: 'map.motion.running',
  cycling: 'map.motion.cycling',
  automotive: 'map.motion.automotive',
} as const satisfies Readonly<Record<DrawnMotion, string>>;

/** Le déplacement à montrer : servi, frais et dessiné. */
export function shownMotion({ motion, updatedAt, now }: { readonly motion: SharedLocationMotion | undefined; readonly updatedAt: string; readonly now: number }): DrawnMotion | null {
  if (!isDrawn(motion)) return null;
  const at = Date.parse(updatedAt);
  return Number.isFinite(at) && now - at < MOTION_FRESH_MS ? motion : null;
}

/** Le temps restant du partage, en minutes entières ; `null` s'il est échu. */
export function remainingMinutes({ expiresAt, now }: { readonly expiresAt: string; readonly now: number }): number | null {
  const left = Date.parse(expiresAt) - now;
  return Number.isFinite(left) && left > 0 ? Math.ceil(left / 60_000) : null;
}

/** La batterie et l'écoute ne se montrent qu'à ce que le cercle servi ouvre. */
export const cardSignalsOpen = (circle: RelationLevel | undefined): { readonly battery: boolean; readonly listening: boolean } => ({
  battery: circleOpens(circle, 'device.battery'),
  listening: circleOpens(circle, 'listening.category'),
});

/**
 * Ce qui vit derrière ⋯, dans l'ordre du menu. L'historique d'un Sang n'y est pas : le web n'a pas l'écran qui le
 * montre, et un geste n'existe que s'il a un effet sur ce client. L'itinéraire n'y est plus (#24044) : c'est le lien
 * de la distance, sur la fiche. « Tu vas bien ? » suit le Bring et « Dispo pour un appel ? » la dispo d'appel (#25271,
 * iso `UnifiedMapCardOverflow.askWellbeing` / `.askCall`), jamais hors ligne.
 */
export const CARD_OVERFLOW = ['shareMine', 'askExtend', 'pullBattery', 'askWellbeing', 'askCall'] as const;
export type CardOverflow = (typeof CARD_OVERFLOW)[number];

export function cardOverflow({
  circle,
  offline,
  sharesMineByDefault,
  canAskExtend,
}: {
  readonly circle: RelationLevel | undefined;
  readonly offline: boolean;
  /** « Partager la mienne » n'a pas lieu d'être : ma position part déjà vers elle, ou le verdict de la paire ne l'ouvre pas. */
  readonly sharesMineByDefault: boolean;
  readonly canAskExtend: boolean;
}): readonly CardOverflow[] {
  const offers: Readonly<Record<CardOverflow, boolean>> = {
    shareMine: !sharesMineByDefault,
    askExtend: canAskExtend && !offline,
    pullBattery: circleOpens(circle, 'device.battery.pull') && !offline,
    askWellbeing: circleOpens(circle, 'bring') && !offline,
    askCall: circleOpens(circle, 'presence.callAvailability') && !offline,
  };
  return CARD_OVERFLOW.filter((item) => offers[item]);
}

/** Le trait de moi à la personne choisie : de ma position à la sienne TELLE QUE SERVIE, et sa distance en mètres. */
export type PersonTrace = { readonly from: GeoPoint; readonly to: GeoPoint; readonly meters: number };

/**
 * Le trait (#22711, miroir de `UnifiedMapPersonTrace` d'iOS). Sans ma position ou sans personne choisie, rien ; et
 * rien pour un partage flou (décision de l'issue) : un chemin vers un point arrondi le ferait passer pour exact.
 */
export function personTrace({ person, me }: { readonly person: (GeoPoint & { readonly precision: SharedLocationPrecision }) | null; readonly me: GeoPoint | null }): PersonTrace | null {
  if (person === null || me === null || person.precision !== 'exact') return null;
  const to = { latitude: person.latitude, longitude: person.longitude };
  const distance = resolveDistance({ from: me, to, precision: 'exact' });
  return distance.kind === 'exact' ? { from: me, to, meters: distance.meters } : null;
}

/**
 * Bring sur la fiche (#22711, miroir de `UnifiedMapCardBring.isShown`) : ce que la passerelle ferme est absent, sans
 * cadenas ; un quota épuisé retire l'action, sauf pendant que le Bring envoyé sonne encore.
 */
export function bringOffered({ availability, ringing }: { readonly availability: BringAvailabilityView | null; readonly ringing: boolean }): boolean {
  if (availability === null || !availability.available) return false;
  return availability.remainingToday !== 0 || ringing;
}

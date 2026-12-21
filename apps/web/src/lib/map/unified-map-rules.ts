import type { RelationLevel } from '@meeshy/shared/types/relation';
import { RELATION_LEVELS } from '@meeshy/shared/types/relation';
import type { SharedLocationPrecision } from '@meeshy/shared/types/shared-location-constants';
import { RELATION_FEATURE_MIN_LEVEL, type RelationFeature } from '@meeshy/shared/utils/relation-levels';

import { sharedLocationDistanceMeters } from '@/lib/shared-locations/shared-location-sending';

import { PUBLICATION_MODES, type PublicationKind, type PublicationMode } from './publications';
import type { GeoPoint } from './slippy';

/**
 * **LES RÈGLES DE LA CARTE UNIFIÉE** (#22650, miroir de `UnifiedMapRules.swift` — SDK iOS — et de
 * `UnifiedMapStage.make`, planche `docs/product/carte-unifiee-vue-finale.html`). Une seule carte porte deux couches :
 * la densité des publications par type, et les personnes qui me partagent leur position. Des fonctions pures : elles ne
 * lisent aucun service, ne rendent aucune position plus fine et n'ouvrent rien que la loi d'accès
 * (`RELATION_FEATURE_MIN_LEVEL`) n'ouvre déjà. Les écrans les projettent.
 */

export type UnifiedMapFocus = 'friends' | 'publications';
export type UnifiedMapTouch = 'denseZone' | 'publication' | 'person' | 'rail' | 'emptyMap';

/** D'où l'on ouvre la carte : le bouton de Chats, celui de Feed, une personne (fiche, notification), un lieu. */
export type UnifiedMapEntry = { readonly kind: 'chats' } | { readonly kind: 'feed' } | { readonly kind: 'person'; readonly id: string } | { readonly kind: 'place' };

export const entryFocus = (entry: UnifiedMapEntry): UnifiedMapFocus => (entry.kind === 'chats' || entry.kind === 'person' ? 'friends' : 'publications');

export const entrySelectedPersonId = (entry: UnifiedMapEntry): string | null => (entry.kind === 'person' ? entry.id : null);

/** Le focus après un toucher : aucun interrupteur, c'est ce qu'on touche qui choisit. Les deux couches restent visibles. */
export function focusAfter(focus: UnifiedMapFocus, touch: UnifiedMapTouch): UnifiedMapFocus {
  if (touch === 'denseZone' || touch === 'publication') return 'publications';
  if (touch === 'person' || touch === 'rail') return 'friends';
  return focus;
}

const DIMMED_DENSITY = 0.3;
const DIMMED_PEOPLE = 0.55;

/**
 * Les opacités des deux couches. La densité ne s'atténue que derrière des amis localisés : seule sur la carte, elle
 * reste pleine. Les épingles d'amis s'atténuent côté publications (#22640) ; la mienne jamais (l'hôte ne l'atténue pas).
 */
export const layerOpacities = ({ focus, locatedPeople }: { readonly focus: UnifiedMapFocus; readonly locatedPeople: number }): { readonly density: number; readonly people: number } => ({
  density: locatedPeople === 0 || focus === 'publications' ? 1 : DIMMED_DENSITY,
  people: focus === 'friends' ? 1 : DIMMED_PEOPLE,
});

/** Le rail d'avatars est déplié côté amis, replié en poignée côté publications. */
export const railExpanded = (focus: UnifiedMapFocus): boolean => focus === 'friends';

/** Une puce de type bascule son type ; le dernier type allumé ne s'éteint pas : la carte ne se vide jamais par le filtre. */
export function toggleKind(enabled: ReadonlySet<PublicationKind>, kind: PublicationKind): ReadonlySet<PublicationKind> {
  if (!enabled.has(kind)) return new Set([...enabled, kind]);
  if (enabled.size <= 1) return enabled;
  return new Set([...enabled].filter((candidate) => candidate !== kind));
}

export type MapLayer = 'people' | 'publications';

/** Une bannière de la carte (planche, états E2 à E4) : elle dit, sans jamais cacher la carte. */
export type MapNotice = { readonly kind: 'offline' } | { readonly kind: 'layerFailed'; readonly layer: MapLayer } | { readonly kind: 'locationRefused' };

/**
 * Hors ligne, UNE bannière le dit (les échecs qui en découlent ne s'y ajoutent pas) ; une couche en échec est nommée
 * seule, l'autre reste ; ma position refusée s'ajoute. La carte ne dit jamais « rien ici » (#21420).
 */
export function mapNotices({
  offline,
  peopleFailed,
  publicationsFailed,
  locationRefused,
}: {
  readonly offline: boolean;
  readonly peopleFailed: boolean;
  readonly publicationsFailed: boolean;
  readonly locationRefused: boolean;
}): readonly MapNotice[] {
  const failed: readonly MapNotice[] = [
    ...(peopleFailed ? [{ kind: 'layerFailed', layer: 'people' } as const] : []),
    ...(publicationsFailed ? [{ kind: 'layerFailed', layer: 'publications' } as const] : []),
  ];
  return [...(offline ? [{ kind: 'offline' } as const] : failed), ...(locationRefused ? [{ kind: 'locationRefused' } as const] : [])];
}

/** « Visible par N personnes » : la capsule ne paraît que si quelqu'un me voit. */
export const viewersCount = (recipients: number): number | null => (recipients > 0 ? recipients : null);

const nextOf = <T>(value: T, order: readonly T[]): T => {
  const index = order.indexOf(value);
  return order[(index + 1) % order.length] ?? value;
};

/** L'affichage des publications, que le premier bouton flottant fait tourner : densité, épingles, liste. */
export const nextPublicationMode = (mode: PublicationMode): PublicationMode => nextOf(mode, PUBLICATION_MODES);

export const MAP_STYLES = ['standard', 'satellite', 'relief'] as const;
export type MapStyle = (typeof MAP_STYLES)[number];

/**
 * Les fonds que le web sait peindre : le plan (OpenStreetMap) et le satellite (imagerie Esri, celle d'Android). Le
 * relief attend sa source (#22660) : le bouton ne propose pas un fond qu'il ne saurait dessiner.
 */
export const WEB_MAP_STYLES: readonly MapStyle[] = ['standard', 'satellite'];

/** Le fond suivant parmi ceux qu'on sait peindre, dans l'ordre plan → satellite → relief. */
export const nextMapStyle = (style: MapStyle, available: readonly MapStyle[]): MapStyle => nextOf(style, MAP_STYLES.filter((candidate) => available.includes(candidate)));

/** Un fond retenu qu'on ne reconnaît pas, ou qu'on ne sait pas peindre, revient au plan. */
export const mapStyleOf = (stored: string | null, available: readonly MapStyle[]): MapStyle => available.find((style) => style === stored) ?? 'standard';

/** Une personne telle que le rail la range : son cercle servi et sa distance à moi, quand ma position est connue. */
export type RailPlacement = { readonly id: string; readonly circle: RelationLevel | undefined; readonly distanceMeters: number | null };

const CIRCLE_RANK: Readonly<Partial<Record<RelationLevel, number>>> = { BLOOD: 0, CLOSE: 1, FRIEND: 2 };
const circleRank = (circle: RelationLevel | undefined): number => (circle === undefined ? 3 : (CIRCLE_RANK[circle] ?? 3));

/** L'ordre croissant de deux distances, les inconnues à la fin ; `0` quand elles ne départagent pas. */
function ascending(left: number | null, right: number | null): number {
  if (left !== null && right !== null && left !== right) return left < right ? -1 : 1;
  if (left !== null && right === null) return -1;
  if (left === null && right !== null) return 1;
  return 0;
}

const byId = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0);
const nearer = (left: RailPlacement, right: RailPlacement): number => ascending(left.distanceMeters, right.distanceMeters) || byId(left.id, right.id);

/** Sans casse ni accent, et sans dépendre de la langue du poste : le même ordre partout. */
const folded = (name: string): string => name.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

/**
 * Du plus près au plus loin quand au moins une distance est connue ; sinon par cercle (Sang, Proche, Ami, non servi),
 * puis par nom, l'identifiant départageant.
 */
export function railOrder({ people, names }: { readonly people: readonly RailPlacement[]; readonly names: Readonly<Record<string, string>> }): readonly string[] {
  const knowsADistance = people.some((item) => item.distanceMeters !== null);
  const sorted = [...people].sort((left, right) => {
    if (knowsADistance) return nearer(left, right);
    const byCircle = circleRank(left.circle) - circleRank(right.circle);
    if (byCircle !== 0) return byCircle;
    return byId(folded(names[left.id] ?? left.id), folded(names[right.id] ?? right.id)) || byId(left.id, right.id);
  });
  return sorted.map((item) => item.id);
}

export type RailDirection = 'next' | 'previous';

/**
 * La personne suivante ou précédente dans l'ordre du rail. `null` en bout de rail (la fiche résiste, sans boucle) ;
 * une personne sortie du rail rend la main à la première.
 */
export function railNeighbor({ selected, rail, direction }: { readonly selected: string | null; readonly rail: readonly string[]; readonly direction: RailDirection }): string | null {
  const index = selected === null ? -1 : rail.indexOf(selected);
  if (index === -1) return rail[0] ?? null;
  return rail[direction === 'next' ? index + 1 : index - 1] ?? null;
}

/** Une personne localisée, telle que la liste d'une zone la range. */
export type ZonePerson = { readonly id: string; readonly circle: RelationLevel | undefined; readonly point: GeoPoint };

/**
 * Les personnes du cercle demandé, de la plus proche de la zone à la plus éloignée. Un cercle non servi n'entre dans
 * aucune liste : on ne range personne dans un cercle qu'on ne connaît pas.
 */
export function zonePeopleOrder({ people, zone, circle }: { readonly people: readonly ZonePerson[]; readonly zone: GeoPoint; readonly circle: RelationLevel }): readonly string[] {
  return people
    .filter((item) => item.circle === circle)
    .map((item): RailPlacement => ({ id: item.id, circle: item.circle, distanceMeters: sharedLocationDistanceMeters(zone, item.point) }))
    .sort(nearer)
    .map((item) => item.id);
}

/** La distance qui se dit sur la fiche d'une personne. */
export type UnifiedMapDistance =
  | { readonly kind: 'exact'; readonly meters: number; readonly walkingMinutes: number | null }
  | { readonly kind: 'approximate'; readonly meters: number }
  | { readonly kind: 'unknown' };

const WALKING_METERS_PER_MINUTE = 80;
const WALKING_CEILING_METERS = 15_000;
/** Le pas d'arrondi d'une distance vers une position floutée : la maille servie (quartier ≈ 1 km, ville ≈ 10 km). */
const APPROXIMATION_STEP_METERS: Readonly<Record<SharedLocationPrecision, number | null>> = { exact: null, neighborhood: 1_000, city: 10_000 };

/** Les minutes à pied, arrondies, jamais sous une minute ; `null` au-delà du plafond ou sur une distance illisible. */
const walkingMinutes = (meters: number): number | null =>
  Number.isFinite(meters) && meters >= 0 && meters <= WALKING_CEILING_METERS ? Math.max(1, Math.round(meters / WALKING_METERS_PER_MINUTE)) : null;

/**
 * Calculée sur l'appareil ; un partage flou ne rend jamais un chiffre qui affinerait la position que la personne a
 * choisi d'arrondir.
 */
export function resolveDistance({ from, to, precision }: { readonly from: GeoPoint | null; readonly to: GeoPoint; readonly precision: SharedLocationPrecision }): UnifiedMapDistance {
  if (from === null) return { kind: 'unknown' };
  const meters = sharedLocationDistanceMeters(from, to);
  if (!Number.isFinite(meters)) return { kind: 'unknown' };
  const step = APPROXIMATION_STEP_METERS[precision];
  if (step === null) return { kind: 'exact', meters, walkingMinutes: walkingMinutes(meters) };
  return { kind: 'approximate', meters: Math.max(step, Math.round(meters / step) * step) };
}

export const PERSON_ACTIONS = ['call', 'write', 'talkie', 'bring'] as const;
export type PersonAction = (typeof PERSON_ACTIONS)[number];

/** Le cercle servi ouvre-t-il cette feature ? Un cercle non servi n'ouvre rien qui dépende de lui. */
export const circleOpens = (circle: RelationLevel | undefined, feature: RelationFeature): boolean =>
  circle !== undefined && RELATION_LEVELS.indexOf(circle) >= RELATION_LEVELS.indexOf(RELATION_FEATURE_MIN_LEVEL[feature]);

/**
 * Les actions offertes, dans l'ordre de la fiche. Ce que le cercle n'ouvre pas est absent, sans cadenas. Hors ligne,
 * seul écrire reste : il part en file.
 */
export function offeredPersonActions({ circle, offline, bringAvailable }: { readonly circle: RelationLevel | undefined; readonly offline: boolean; readonly bringAvailable: boolean }): readonly PersonAction[] {
  const offers: Readonly<Record<PersonAction, boolean>> = {
    call: !offline,
    write: true,
    talkie: !offline && circleOpens(circle, 'talkie'),
    bring: !offline && bringAvailable && circleOpens(circle, 'bring'),
  };
  return PERSON_ACTIONS.filter((action) => offers[action]);
}

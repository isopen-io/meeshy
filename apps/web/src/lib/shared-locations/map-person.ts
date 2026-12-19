import type { GeoPoint } from '@/lib/map/slippy';
import type { UnifiedMapEntry } from '@/lib/map/unified-map-rules';

/**
 * **L'ADRESSE DE LA CARTE D'UNE PERSONNE** (#18881, #20540) — `/positions?person=<id>`, la carte de mes
 * proches posée sur cette personne. Deux chemins y mènent : « Voir sur la carte » de la fiche, et le toucher
 * de l'alerte « un Sang s'approche » (`blood_proximity`). Le paramètre vit ici, hors de tout composant, parce
 * que le résolveur des notifications (`lib/notifications/target.ts`) le lit, et que son jumeau du service
 * worker (`public/sw-push.js`) est tenu égal par `scripts/check-push-target-parity.mjs`.
 */
export const MAP_PERSON_PARAM = 'person';

export const mapHrefOf = (personId: string): string => `/positions?${MAP_PERSON_PARAM}=${encodeURIComponent(personId)}`;

/**
 * **LA CARTE OUVERTE SUR MOI, LA FEUILLE DE PARTAGE OUVERTE** (#21567, iso `UnifiedMapOpening.sharing`) —
 * `/positions?share=1`, l'adresse de « Ma position » depuis mon profil : la carte centrée sur moi quand le
 * navigateur connaît ma position, et la feuille de partage d'entrée.
 */
export const MAP_SHARING_PARAM = 'share';

export const mapSharingHref = (): string => `/positions?${MAP_SHARING_PARAM}=1`;

/**
 * **LA CARTE UNIFIÉE, SES DEUX ENTRÉES DE PLUS** (#22651, iso `UnifiedMapEntry.feed` / `.place`) —
 * `/positions?focus=publications`, la porte du Feed : la carte s'ouvre côté publications ; `/positions?at=<lat>,<lng>`,
 * un lieu de publication : la carte s'y pose, côté publications. Les adresses d'avant gardent leur sens.
 */
export const MAP_FOCUS_PARAM = 'focus';
export const MAP_AT_PARAM = 'at';

export const mapPublicationsHref = (): string => `/positions?${MAP_FOCUS_PARAM}=publications`;

export const mapPlaceHref = (point: GeoPoint): string => `/positions?${new URLSearchParams({ [MAP_AT_PARAM]: `${point.latitude},${point.longitude}` }).toString()}`;

export type MapOpening = { readonly entry: UnifiedMapEntry; readonly at: GeoPoint | null; readonly opensSharing: boolean };

const within = (value: number, bound: number): boolean => Number.isFinite(value) && value >= -bound && value <= bound;

/** Un lieu lisible ; sinon `null`, et la carte s'ouvre comme sans lui. */
function placeOf(raw: string | null): GeoPoint | null {
  const parts = (raw ?? '').split(',');
  if (parts.length !== 2 || parts.some((part) => part.trim() === '')) return null;
  const [latitude, longitude] = parts.map(Number);
  return latitude !== undefined && longitude !== undefined && within(latitude, 90) && within(longitude, 180) ? { latitude, longitude } : null;
}

/** L'entrée que l'adresse décrit : une personne d'abord, puis un lieu, puis la porte du Feed, sinon Chats. */
export function mapOpeningOf(search: URLSearchParams): MapOpening {
  const opensSharing = search.get(MAP_SHARING_PARAM) === '1';
  const person = search.get(MAP_PERSON_PARAM) ?? '';
  const at = placeOf(search.get(MAP_AT_PARAM));
  const entry: UnifiedMapEntry =
    person !== '' ? { kind: 'person', id: person } : at !== null ? { kind: 'place' } : search.get(MAP_FOCUS_PARAM) === 'publications' ? { kind: 'feed' } : { kind: 'chats' };
  return { entry, at: entry.kind === 'place' ? at : null, opensSharing };
}

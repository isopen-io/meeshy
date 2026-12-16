import type { BatteryReaderState } from '@meeshy/shared/types/battery';
import type { NearbyDensityCell } from '@meeshy/shared/types/nearby-density';

import type { MapPublication } from '@/lib/map/publications';
import type { GeoBbox, GeoPoint } from '@/lib/map/slippy';

import { minutesAgo } from './fixtures-base';
import { feedPostDefaults, POST_IMAGE_FR, POST_TEXT_RANK2, REEL_PORTRAIT } from './fixtures-feed';
import type { SharedLocation } from './shared-locations';

/**
 * **LE CORPUS DE RECETTE DE LA CARTE** (#24044) — trois personnes du corpus de base qui me partagent leur position
 * autour de Paris, chacune à une précision et dans un cercle différents, et trois publications proches. La carte était
 * VIDE en démonstration : ni sa fiche de personne, ni sa minicarte, ni ses rangées de zone n'étaient mesurables par le
 * gate de verbosité, ni photographiables.
 *
 * - Amina (Sang, position exacte, en marche) porte un épisode de batterie : la seule dont le glyphe paraît.
 * - Kwame (Proche, quartier) et Fatou (Amie, ville) n'ont PAS de batterie servie — le contre-témoin : rien ne se fabrique.
 * - Fatou est hors ligne dans le corpus de base (`lastActiveAt` à quatre minutes) et sa position date de 42 minutes.
 */

const MAP_FIXTURE_CENTER = { latitude: 48.8566, longitude: 2.3522 } as const;

const inMinutes = (minutes: number): string => new Date(Date.now() + minutes * 60_000).toISOString();

const KM_PER_DEGREE = 111;

const within = (point: GeoPoint, frame: GeoPoint & { readonly radiusKm: number }): boolean =>
  Math.abs(point.latitude - frame.latitude) * KM_PER_DEGREE <= frame.radiusKm &&
  Math.abs(point.longitude - frame.longitude) * KM_PER_DEGREE * Math.cos((frame.latitude * Math.PI) / 180) <= frame.radiusKm;

const inside = (point: GeoPoint, bbox: GeoBbox): boolean =>
  point.latitude >= bbox.minLatitude && point.latitude <= bbox.maxLatitude && point.longitude >= bbox.minLongitude && point.longitude <= bbox.maxLongitude;

export function fixtureSharedLocations(bbox: GeoBbox): readonly SharedLocation[] {
  const all: readonly SharedLocation[] = [
    {
      userId: 'u-amina',
      latitude: 48.8606,
      longitude: 2.3376,
      precision: 'exact',
      radiusMeters: 0,
      circle: 'BLOOD',
      updatedAt: minutesAgo(4).toISOString(),
      expiresAt: inMinutes(52),
      motion: 'walking',
    },
    {
      userId: 'u-kwame',
      latitude: 48.867,
      longitude: 2.363,
      precision: 'neighborhood',
      radiusMeters: 500,
      circle: 'CLOSE',
      updatedAt: minutesAgo(0).toISOString(),
      expiresAt: inMinutes(410),
    },
    {
      userId: 'u-fatou',
      latitude: 48.84,
      longitude: 2.32,
      precision: 'city',
      radiusMeters: 5000,
      circle: 'FRIEND',
      updatedAt: minutesAgo(42).toISOString(),
      expiresAt: inMinutes(18),
    },
  ];
  return all.filter((location) => inside(location, bbox));
}

export function fixtureBatterySnapshot(): readonly BatteryReaderState[] {
  return [{ userId: 'u-amina', phase: 'low', level: 18, charging: false, lowPower: true, measuredAt: minutesAgo(3).toISOString() }];
}

const publication = (post: MapPublication['post'], kind: MapPublication['kind'], latitude: number, longitude: number, distanceMeters: number): MapPublication => ({
  id: post.id,
  kind,
  point: { latitude, longitude },
  distanceMeters,
  post,
  geoSource: 'PLACE',
  originCity: null,
});

type Frame = GeoPoint & { readonly radiusKm: number };

const MOOD_CANAL: MapPublication['post'] = {
  ...feedPostDefaults,
  id: 'status-canal',
  type: 'STATUS',
  createdAt: minutesAgo(9),
  author: { id: 'u-feed-omar', username: 'omar.haddad', displayName: 'Omar Haddad' },
  content: 'Café au bord du canal',
  originalLanguage: 'fr',
  moodEmoji: '☕',
  metadata: { location: { latitude: 48.8722, longitude: 2.3655, name: 'Canal Saint-Martin', address: null, category: null } },
};

export function fixtureNearbyPublications(frame: Frame): readonly MapPublication[] {
  return [
    publication(POST_IMAGE_FR, 'POST', 48.8584, 2.2945, 4300),
    publication(POST_TEXT_RANK2, 'POST', 48.853, 2.3499, 430),
    publication(REEL_PORTRAIT, 'REEL', 48.8738, 2.295, 4600),
    publication(MOOD_CANAL, 'STATUS', 48.8722, 2.3655, 2000),
  ].filter((item) => within(item.point, frame));
}

export function fixtureNearbyDensity(frame: Frame): readonly NearbyDensityCell[] {
  const cells: readonly NearbyDensityCell[] = [
    { cellLat: MAP_FIXTURE_CENTER.latitude, cellLng: MAP_FIXTURE_CENTER.longitude, count: 3, byType: { POST: 1, REEL: 1, STORY: 0, STATUS: 1 } },
    { cellLat: 48.8584, cellLng: 2.2945, count: 1, byType: { POST: 1, REEL: 0, STORY: 0 } },
  ];
  return cells.filter((cell) => within({ latitude: cell.cellLat, longitude: cell.cellLng }, frame));
}

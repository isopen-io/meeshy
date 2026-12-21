import type { PlaceParts } from '@/lib/map/place-title';
import type { GeoPoint } from '@/lib/map/slippy';

type Box = { readonly south: number; readonly north: number; readonly west: number; readonly east: number };

const inside = (point: GeoPoint, box: Box): boolean => point.latitude >= box.south && point.latitude <= box.north && point.longitude >= box.west && point.longitude <= box.east;

const FRANCE: Box = { south: 42.3, north: 51.1, west: -4.8, east: 8.2 };
const ILE_DE_FRANCE: Box = { south: 48.1, north: 49.25, west: 1.45, east: 3.56 };
const PARIS: Box = { south: 48.815, north: 48.902, west: 2.224, east: 2.47 };
const DISTRICTS: readonly { readonly box: Box; readonly district: string; readonly landmark: string }[] = [
  { box: { south: 48.851, north: 48.864, west: 2.345, east: 2.37 }, district: 'Le Marais', landmark: 'Hôtel de Ville' },
  { box: { south: 48.864, north: 48.885, west: 2.35, east: 2.375 }, district: 'Canal Saint-Martin', landmark: 'Quai de Valmy' },
  { box: { south: 48.85, north: 48.866, west: 2.28, east: 2.31 }, district: 'Gros-Caillou', landmark: 'Tour Eiffel' },
  { box: { south: 48.866, north: 48.88, west: 2.28, east: 2.31 }, district: 'Champs-Élysées', landmark: 'Arc de Triomphe' },
];

export function fixturePlaceParts(center: GeoPoint): PlaceParts {
  if (!inside(center, FRANCE)) return { water: 'Océan Atlantique' };
  if (!inside(center, ILE_DE_FRANCE)) return { country: 'France' };
  if (!inside(center, PARIS)) return { country: 'France', region: 'Île-de-France' };
  const found = DISTRICTS.find((entry) => inside(center, entry.box));
  return { country: 'France', region: 'Île-de-France', city: 'Paris', ...(found === undefined ? {} : { district: found.district, landmark: found.landmark }) };
}

/** LA DISTANCE D'UN SANG (#18752) — les clés `distance.*`, source française : `catalog-distance-fr.ts`. */
import type { DistanceCatalog } from '../i18n-distance-catalog';

const de = {
  'distance.title': 'Entfernung',
  'distance.at': '{distance} entfernt',
  'distance.near': 'ganz in der Nähe',
  'distance.spoken': '{name} ist {distance} entfernt',
  'distance.spokenNear': '{name} ist ganz in der Nähe',
} as const satisfies DistanceCatalog;

export default de;

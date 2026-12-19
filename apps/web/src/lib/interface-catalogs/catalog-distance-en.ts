/** LA DISTANCE D'UN SANG (#18752) — les clés `distance.*`, source française : `catalog-distance-fr.ts`. */
import type { DistanceCatalog } from '../i18n-distance-catalog';

const en = {
  'distance.title': 'Distance',
  'distance.at': '{distance} away',
  'distance.near': 'nearby',
  'distance.spoken': '{name} is {distance} away',
  'distance.spokenNear': '{name} is nearby',
} as const satisfies DistanceCatalog;

export default en;

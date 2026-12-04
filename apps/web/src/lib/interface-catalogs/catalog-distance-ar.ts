/** LA DISTANCE D'UN SANG (#18752) — les clés `distance.*`, source française : `catalog-distance-fr.ts`. */
import type { DistanceCatalog } from '../i18n-distance-catalog';

const ar = {
  'distance.title': 'المسافة',
  'distance.at': 'على بعد {distance}',
  'distance.near': 'على مقربة',
  'distance.spoken': '{name} على بعد {distance}',
  'distance.spokenNear': '{name} على مقربة',
} as const satisfies DistanceCatalog;

export default ar;

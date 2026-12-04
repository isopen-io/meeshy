/** LA DISTANCE D'UN SANG (#18752) — les clés `distance.*`, source française : `catalog-distance-fr.ts`. */
import type { DistanceCatalog } from '../i18n-distance-catalog';

const it = {
  'distance.title': 'Distanza',
  'distance.at': 'a {distance}',
  'distance.near': 'qui vicino',
  'distance.spoken': '{name} è a {distance}',
  'distance.spokenNear': '{name} è qui vicino',
} as const satisfies DistanceCatalog;

export default it;

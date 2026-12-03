/** LA DISTANCE D'UN SANG (#18752) — les clés `distance.*`, source française : `catalog-distance-fr.ts`. */
import type { DistanceCatalog } from '../i18n-distance-catalog';

const es = {
  'distance.title': 'Distancia',
  'distance.at': 'a {distance}',
  'distance.near': 'muy cerca',
  'distance.spoken': '{name} está a {distance}',
  'distance.spokenNear': '{name} está muy cerca',
} as const satisfies DistanceCatalog;

export default es;

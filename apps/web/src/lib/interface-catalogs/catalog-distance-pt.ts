/** LA DISTANCE D'UN SANG (#18752) — les clés `distance.*`, source française : `catalog-distance-fr.ts`. */
import type { DistanceCatalog } from '../i18n-distance-catalog';

const pt = {
  'distance.title': 'Distância',
  'distance.at': 'a {distance}',
  'distance.near': 'bem perto',
  'distance.spoken': '{name} está a {distance}',
  'distance.spokenNear': '{name} está bem perto',
} as const satisfies DistanceCatalog;

export default pt;

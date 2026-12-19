/**
 * LA CARTE DE DENSITÉ DES PUBLICATIONS (#21321) — `GET /posts/nearby/density`.
 *
 * Une cellule porte toujours `cellLat`, `cellLng` et un `count` entier : c'est ce qu'un
 * ancien client décode. Au seuil d'effectif et au-dessus, elle porte en plus `byType`.
 * Sous le seuil, `byType` manque et `count` vaut {@link NEARBY_DENSITY_MASKED_COUNT} :
 * une présence, ni un type ni un compte exact. Le seuil se juge sur les types peints
 * ({@link NEARBY_DENSITY_TYPES}) ; `byType` compte en plus les STATUS (#24047).
 */

/**
 * L'effectif minimal d'une cellule qui montre ses types et son compte. Il valait 3
 * (proposition #21332) ; le porteur l'a ramené à 1 le 2026-12-04 (#21598, #21599) : la carte
 * montre le nombre de chaque zone et la toucher l'ouvre, comme la liste sert déjà ces
 * publications en entier.
 */
export const NEARBY_DENSITY_MIN_CELL_COUNT = 1;

/** Le `count` d'une cellule sous le seuil : « il y a quelque chose ici », jamais un compte. */
export const NEARBY_DENSITY_MASKED_COUNT = 1;

/**
 * Les types qui décident du SEUIL et que la carte de densité peint depuis #21321. Un STATUS
 * n'en fait pas partie : il ne fait pas franchir le seuil à une cellule.
 */
export const NEARBY_DENSITY_TYPES = ['POST', 'REEL', 'STORY'] as const;
export type NearbyDensityType = (typeof NEARBY_DENSITY_TYPES)[number];

/**
 * Les types que `byType` COMPTE (#24047) : les trois peints, puis STATUS. La clé `STATUS` est
 * un AJOUT — absente d'une passerelle antérieure, ignorée d'un client antérieur — et elle ne
 * change ni le seuil ni `count`, qui comptait déjà les STATUS.
 */
export const NEARBY_DENSITY_COUNTED_TYPES = [...NEARBY_DENSITY_TYPES, 'STATUS'] as const;
export type NearbyDensityCountedType = (typeof NEARBY_DENSITY_COUNTED_TYPES)[number];

export type NearbyDensityByType = Readonly<Record<NearbyDensityType, number>> & {
  /** Absent d'une passerelle antérieure à #24047 : se lit « inconnu », pas zéro. */
  readonly STATUS?: number;
};

export type NearbyDensityCell = {
  readonly cellLat: number;
  readonly cellLng: number;
  readonly count: number;
  readonly byType?: NearbyDensityByType;
};

export const nearbyDensityCellSchema = {
  type: 'object',
  required: ['cellLat', 'cellLng', 'count'],
  properties: {
    cellLat: { type: 'number' },
    cellLng: { type: 'number' },
    count: { type: 'integer' },
    byType: {
      type: 'object',
      properties: {
        POST: { type: 'integer' },
        REEL: { type: 'integer' },
        STORY: { type: 'integer' },
        STATUS: { type: 'integer' },
      },
    },
  },
} as const;

export const nearbyDensityResponseSchema = {
  type: 'object',
  properties: {
    success: { type: 'boolean' },
    data: { type: 'array', items: nearbyDensityCellSchema },
  },
} as const;

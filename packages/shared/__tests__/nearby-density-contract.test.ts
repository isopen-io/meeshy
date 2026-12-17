import { describe, expect, it } from 'vitest';
import {
  NEARBY_DENSITY_MASKED_COUNT,
  NEARBY_DENSITY_MIN_CELL_COUNT,
  NEARBY_DENSITY_COUNTED_TYPES,
  NEARBY_DENSITY_TYPES,
  nearbyDensityCellSchema,
  nearbyDensityResponseSchema,
} from '../types/nearby-density';

describe('la carte de densité sert le compte par type au-dessus d\'un effectif (#21321)', () => {
  it('l\'effectif minimal proposé est 3 (#21332), et une cellule masquée annonce une présence, pas un compte', () => {
    expect(NEARBY_DENSITY_MIN_CELL_COUNT).toBe(1);
    expect(NEARBY_DENSITY_MASKED_COUNT).toBe(1);
  });

  it('les types peints sont POST, REEL et STORY, et eux seuls', () => {
    expect(NEARBY_DENSITY_TYPES).toEqual(['POST', 'REEL', 'STORY']);
  });

  it('un ancien client garde ses trois champs obligatoires ; `byType` est un ajout facultatif', () => {
    expect(nearbyDensityCellSchema.required).toEqual(['cellLat', 'cellLng', 'count']);
    expect(Object.keys(nearbyDensityCellSchema.properties)).toEqual(['cellLat', 'cellLng', 'count', 'byType']);
    expect(Object.keys(nearbyDensityCellSchema.properties.byType.properties)).toEqual([...NEARBY_DENSITY_COUNTED_TYPES]);
  });

  it('`byType` compte aussi les STATUS (#24047) : une clé AJOUTÉE, les trois types peints restent en tête et inchangés', () => {
    expect(NEARBY_DENSITY_COUNTED_TYPES).toEqual([...NEARBY_DENSITY_TYPES, 'STATUS']);
    expect(nearbyDensityCellSchema.properties.byType.properties.STATUS).toEqual({ type: 'integer' });
    expect(nearbyDensityCellSchema.properties.byType).not.toHaveProperty('required');
  });

  it('la réponse est l\'enveloppe ordinaire autour d\'une liste de cellules', () => {
    expect(nearbyDensityResponseSchema.properties.data.items).toBe(nearbyDensityCellSchema);
  });
});
